import React, { useMemo, useState } from 'react';
import { BookOpen, Check, ExternalLink, FileText, Power, Search, X } from 'lucide-react';
import { getEffectiveConfig, PATTERN_CATALOG, PATTERN_CATEGORY_LABELS, PATTERN_STRATEGY_PRESETS, type PatternCatalogItem } from '../shared/indicators.ts';
import type { BotConfig, PatternCategory, PatternId } from '../shared/types.ts';

interface PatternGuideProps {
  config: BotConfig;
  onTogglePattern: (id: PatternId) => Promise<void>;
  onUpdatePatterns?: (ids: PatternId[]) => Promise<void>;
  onGoToTerminal: () => void;
}

type GuideBiasFilter = 'ALL' | 'BUY' | 'SELL' | 'NETRAL' | 'VOLUME';
type GuideCategoryFilter = 'ALL' | 'WORKBOOK_100' | PatternCategory;

interface MiniCandleSpec {
  x: number;
  hi: number;
  lo: number;
  o: number;
  c: number;
  bull: boolean;
  label?: string;
}

function renderMiniCandles(candles: MiniCandleSpec[], w = 14) {
  return candles.map((cd, idx) => {
    const color = cd.bull ? '#10B981' : '#EF4444';
    const top = Math.min(cd.o, cd.c);
    const height = Math.max(2.5, Math.abs(cd.o - cd.c));
    return (
      <g key={idx}>
        <line x1={cd.x} y1={cd.hi} x2={cd.x} y2={cd.lo} stroke={color} strokeWidth="1.5" />
        <rect x={cd.x - w / 2} y={top} width={w} height={height} fill={color} rx="1.2" />
        {cd.label && (
          <text x={cd.x - 5} y={Math.max(11, cd.hi - 4)} fill="#94A3B8" fontSize="8" fontFamily="JetBrains Mono, monospace">
            {cd.label}
          </text>
        )}
      </g>
    );
  });
}

function renderWorkbookSchematic(pat: PatternCatalogItem) {
  const bg = '#090D14';
  const id = pat.id;
  const isBull = pat.bias === 'BUY';
  const isNeutral = pat.bias === 'NETRAL';
  const dirColor = isNeutral ? '#38BDF8' : isBull ? '#10B981' : '#EF4444';

  // Harmonics (#84 - #89)
  if (pat.category === 'HARMONIC') {
    const ratioLabel =
      id === 'GARTLEY_HARMONIC'
        ? 'B:0.618 · D:0.786'
        : id === 'BUTTERFLY_HARMONIC'
        ? 'B:0.786 · D:1.27'
        : id === 'SHARK_HARMONIC'
        ? 'C:1.13–1.618 · D:0.886'
        : id === 'CYPHER_HARMONIC'
        ? 'C:1.272–1.414 · D:0.786'
        : id === 'FIVE_O_HARMONIC'
        ? 'B:1.13–1.618 · D:0.50'
        : 'B:0.382 · D:0.786';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <polyline points="22,68 62,22 100,52 132,26 170,84" fill="none" stroke="#A78BFA" strokeWidth="2" />
        <polyline points="170,84 214,34" fill="none" stroke="#10B981" strokeWidth="1.9" strokeDasharray="4 2" />
        <line x1="164" y1="96" x2="244" y2="96" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
        <line x1="170" y1="34" x2="244" y2="34" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
        {([
          [22, 68, 'X'],
          [62, 22, 'A'],
          [100, 52, 'B'],
          [132, 26, 'C'],
        ] as [number, number, string][]).map(([cx, cy, lbl]) => (
          <g key={lbl}>
            <circle cx={cx} cy={cy} r="2.8" fill="#A78BFA" />
            <text x={cx - 4} y={cy < 40 ? cy - 6 : cy + 12} fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
              {lbl}
            </text>
          </g>
        ))}
        <circle cx="170" cy="84" r="3.6" fill="#F59E0B" />
        <text x="150" y="96" fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">PRZ D</text>
        <text x="20" y="102" fill="#94A3B8" fontSize="7.8" fontFamily="JetBrains Mono, monospace">{ratioLabel} (Bull / Bear)</text>
        <text x="220" y="31" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
        <text x="220" y="93" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
      </svg>
    );
  }

  // Wave / Swing (#90 - #95)
  if (pat.category === 'WAVE_SWING') {
    if (id === 'THREE_DRIVES_BULLISH') {
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="22,30 50,58 76,38 106,72 134,52 164,88 212,32" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="50" y1="58" x2="164" y2="88" stroke="#38BDF8" strokeWidth="1.2" strokeDasharray="4 3" />
          <line x1="158" y1="98" x2="242" y2="98" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="164" y1="32" x2="242" y2="32" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="50" cy="58" r="2.8" fill="#38BDF8" />
          <circle cx="106" cy="72" r="2.8" fill="#38BDF8" />
          <circle cx="164" cy="88" r="3.6" fill="#10B981" />
          <text x="44" y="70" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">D1</text>
          <text x="100" y="84" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">D2</text>
          <text x="155" y="100" fill="#34D399" fontSize="8" fontFamily="JetBrains Mono, monospace">D3(1.27–1.618)</text>
          <text x="218" y="29" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
        </svg>
      );
    }
    if (id === 'THREE_DRIVES_BEARISH') {
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="22,82 50,54 76,72 106,40 134,58 164,22 212,82" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="50" y1="54" x2="164" y2="22" stroke="#F59E0B" strokeWidth="1.2" strokeDasharray="4 3" />
          <line x1="158" y1="14" x2="242" y2="14" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="164" y1="82" x2="242" y2="82" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="50" cy="54" r="2.8" fill="#F59E0B" />
          <circle cx="106" cy="40" r="2.8" fill="#F59E0B" />
          <circle cx="164" cy="22" r="3.6" fill="#EF4444" />
          <text x="44" y="46" fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">D1</text>
          <text x="100" y="33" fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">D2</text>
          <text x="155" y="18" fill="#FDA4AF" fontSize="8" fontFamily="JetBrains Mono, monospace">D3(Short)</text>
          <text x="218" y="79" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
        </svg>
      );
    }
    if (id === 'ELLIOTT_IMPULSE_WAVE') {
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="22,88 54,58 76,72 126,22 154,42 192,16" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <polyline points="192,16 218,38 238,28" fill="none" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="3 3" />
          {([
            [54, 54, '1'],
            [76, 84, '2'],
            [126, 17, '3'],
            [154, 54, '4'],
            [192, 13, '5'],
          ] as [number, number, string][]).map(([x, y, lbl]) => (
            <text key={lbl} x={x - 3} y={y} fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">{lbl}</text>
          ))}
          <text x="26" y="102" fill="#94A3B8" fontSize="7.8" fontFamily="JetBrains Mono, monospace">Impulse 5-Wave (Entry W2 / W4)</text>
        </svg>
      );
    }
    if (id === 'ELLIOTT_TRIANGLE') {
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="48" y1="26" x2="178" y2="48" stroke="#38BDF8" strokeWidth="1.4" strokeDasharray="4 3" />
          <line x1="48" y1="84" x2="178" y2="62" stroke="#F59E0B" strokeWidth="1.4" strokeDasharray="4 3" />
          <polyline points="22,88 52,28 84,80 114,38 142,68 172,50 218,24" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <text x="50" y="21" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">A</text>
          <text x="82" y="92" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">B</text>
          <text x="112" y="33" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">C</text>
          <text x="140" y="80" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">D</text>
          <text x="170" y="45" fill="#34D399" fontSize="8" fontFamily="JetBrains Mono, monospace">E→Break</text>
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <polyline points="24,86 64,26 106,58 148,26 184,74 226,24" fill="none" stroke="#A78BFA" strokeWidth="2" />
        <circle cx="184" cy="74" r="3.5" fill="#38BDF8" />
        <text x="61" y="20" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">A</text>
        <text x="103" y="70" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">B</text>
        <text x="145" y="20" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C</text>
        <text x="178" y="88" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">Akhir C / Breakout</text>
      </svg>
    );
  }

  // Wyckoff (#96 - #100)
  if (pat.category === 'WYCKOFF') {
    const isAccum = id === 'WYCKOFF_ACCUMULATION' || id === 'WYCKOFF_SPRING' || id === 'WYCKOFF_REACCUMULATION';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <rect x="44" y="34" width="132" height="44" fill="#1E293B" fillOpacity="0.35" stroke="#475569" strokeDasharray="4 3" />
        {isAccum ? (
          <>
            <polyline points="20,24 54,78 86,36 118,76 144,88 176,34 218,18" fill="none" stroke="#A78BFA" strokeWidth="2" />
            <circle cx="144" cy="88" r="3.5" fill="#10B981" />
            <circle cx="176" cy="34" r="3.5" fill="#38BDF8" />
            <text x="128" y="100" fill="#34D399" fontSize="8" fontFamily="JetBrains Mono, monospace">Spring Sweep</text>
            <text x="178" y="28" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">SOS Break</text>
          </>
        ) : (
          <>
            <polyline points="20,86 54,34 86,76 118,36 144,20 176,78 218,96" fill="none" stroke="#A78BFA" strokeWidth="2" />
            <circle cx="144" cy="20" r="3.5" fill="#EF4444" />
            <circle cx="176" cy="78" r="3.5" fill="#F59E0B" />
            <text x="126" y="15" fill="#FDA4AF" fontSize="8" fontFamily="JetBrains Mono, monospace">UTAD Sweep</text>
            <text x="178" y="88" fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">SOW Break</text>
          </>
        )}
        <text x="52" y="59" fill="#94A3B8" fontSize="8" fontFamily="JetBrains Mono, monospace">Trading Range (TR)</text>
      </svg>
    );
  }

  // Candlesticks (#25 - #83)
  if (pat.category === 'CANDLESTICK') {
    if (isNeutral) {
      // Doji / Spinning Top / High Wave: show indecision candle + breakout confirmation bar
      const wickLo = id === 'FOUR_PRICE_DOJI' ? 54 : 24;
      const wickHi = id === 'FOUR_PRICE_DOJI' ? 54 : 84;
      const bodyHalf = id === 'SPINNING_TOP' || id === 'HIGH_WAVE_CANDLE' ? 6 : 1.5;
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="36" x2="212" y2="36" stroke="#38BDF8" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="28" y1="74" x2="212" y2="74" stroke="#F59E0B" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="94" y1={wickLo} x2="94" y2={wickHi} stroke="#E2E8F0" strokeWidth="1.6" />
          <rect x="85" y={54 - bodyHalf} width="18" height={bodyHalf * 2} fill="#E2E8F0" rx="1" />
          {renderMiniCandles([
            { x: 136, hi: 22, lo: 54, o: 48, c: 28, bull: true, label: 'BO+' },
            { x: 174, hi: 54, lo: 92, o: 60, c: 84, bull: false, label: 'BO-' },
          ], 14)}
          <text x="18" y="22" fill="#94A3B8" fontSize="8" fontFamily="JetBrains Mono, monospace">Indecision → Konfirmasi Close</text>
        </svg>
      );
    }

    // Specific multi-bar & reversal candlestick archetypes (#25 - #83)
    const candles: MiniCandleSpec[] = [];
    const nameLower = pat.name.toLowerCase();
    if (nameLower.includes('hammer') || nameLower.includes('takuri') || nameLower.includes('dragonfly')) {
      candles.push(
        { x: 52, hi: 26, lo: 68, o: 32, c: 62, bull: false },
        { x: 86, hi: 48, lo: 84, o: 52, c: 78, bull: false },
        { x: 122, hi: 54, lo: 96, o: 62, c: 56, bull: true, label: 'Pin' },
        { x: 158, hi: 32, lo: 64, o: 58, c: 36, bull: true, label: 'Conf' }
      );
    } else if (nameLower.includes('shooting') || nameLower.includes('hanging') || nameLower.includes('gravestone')) {
      candles.push(
        { x: 52, hi: 46, lo: 86, o: 80, c: 52, bull: true },
        { x: 86, hi: 30, lo: 66, o: 60, c: 34, bull: true },
        { x: 122, hi: 16, lo: 58, o: 46, c: 52, bull: false, label: 'Pin' },
        { x: 158, hi: 44, lo: 82, o: 50, c: 74, bull: false, label: 'Conf' }
      );
    } else if (nameLower.includes('engulfing') || nameLower.includes('kicking') || nameLower.includes('piercing') || nameLower.includes('dark cloud')) {
      if (isBull) {
        candles.push(
          { x: 56, hi: 30, lo: 72, o: 36, c: 66, bull: false, label: 'Trend' },
          { x: 96, hi: 50, lo: 82, o: 54, c: 76, bull: false, label: 'C1' },
          { x: 136, hi: 24, lo: 84, o: 80, c: 28, bull: true, label: 'C2+' },
          { x: 174, hi: 16, lo: 44, o: 34, c: 20, bull: true, label: 'Go' }
        );
      } else {
        candles.push(
          { x: 56, hi: 40, lo: 82, o: 76, c: 46, bull: true, label: 'Trend' },
          { x: 96, hi: 28, lo: 62, o: 56, c: 34, bull: true, label: 'C1' },
          { x: 136, hi: 26, lo: 86, o: 30, c: 80, bull: false, label: 'C2-' },
          { x: 174, hi: 68, lo: 96, o: 76, c: 90, bull: false, label: 'Go' }
        );
      }
    } else if (nameLower.includes('harami') || nameLower.includes('homing') || nameLower.includes('hawk')) {
      if (isBull) {
        candles.push(
          { x: 54, hi: 22, lo: 66, o: 28, c: 60, bull: false },
          { x: 94, hi: 28, lo: 88, o: 34, c: 82, bull: false, label: 'Mother' },
          { x: 132, hi: 48, lo: 70, o: 64, c: 52, bull: true, label: 'Inside' },
          { x: 170, hi: 22, lo: 56, o: 50, c: 26, bull: true, label: 'Break' }
        );
      } else {
        candles.push(
          { x: 54, hi: 44, lo: 88, o: 82, c: 50, bull: true },
          { x: 94, hi: 22, lo: 84, o: 78, c: 28, bull: true, label: 'Mother' },
          { x: 132, hi: 40, lo: 62, o: 46, c: 58, bull: false, label: 'Inside' },
          { x: 170, hi: 54, lo: 90, o: 60, c: 84, bull: false, label: 'Break' }
        );
      }
    } else if (nameLower.includes('tweezer')) {
      if (isBull) {
        candles.push(
          { x: 54, hi: 26, lo: 66, o: 32, c: 60, bull: false },
          { x: 94, hi: 46, lo: 88, o: 52, c: 76, bull: false, label: 'L1' },
          { x: 132, hi: 42, lo: 88, o: 76, c: 48, bull: true, label: 'L2=' },
          { x: 170, hi: 22, lo: 56, o: 48, c: 26, bull: true, label: 'Go' }
        );
      } else {
        candles.push(
          { x: 54, hi: 44, lo: 84, o: 78, c: 50, bull: true },
          { x: 94, hi: 22, lo: 64, o: 58, c: 34, bull: true, label: 'H1' },
          { x: 132, hi: 22, lo: 68, o: 34, c: 62, bull: false, label: 'H2=' },
          { x: 170, hi: 54, lo: 88, o: 62, c: 82, bull: false, label: 'Go' }
        );
      }
    } else if (nameLower.includes('star') || nameLower.includes('abandoned')) {
      if (isBull) {
        candles.push(
          { x: 54, hi: 24, lo: 72, o: 30, c: 66, bull: false, label: 'C1' },
          { x: 94, hi: 68, lo: 90, o: 78, c: 74, bull: true, label: 'Star' },
          { x: 134, hi: 26, lo: 76, o: 70, c: 32, bull: true, label: 'C3' },
          { x: 172, hi: 16, lo: 42, o: 34, c: 20, bull: true, label: 'Go' }
        );
      } else {
        candles.push(
          { x: 54, hi: 38, lo: 86, o: 80, c: 44, bull: true, label: 'C1' },
          { x: 94, hi: 18, lo: 40, o: 30, c: 34, bull: false, label: 'Star' },
          { x: 134, hi: 34, lo: 84, o: 40, c: 78, bull: false, label: 'C3' },
          { x: 172, hi: 66, lo: 94, o: 74, c: 88, bull: false, label: 'Go' }
        );
      }
    } else if (nameLower.includes('soldiers') || nameLower.includes('crows') || nameLower.includes('block') || nameLower.includes('deliberation')) {
      if (isBull) {
        candles.push(
          { x: 56, hi: 60, lo: 90, o: 84, c: 66, bull: true, label: '1' },
          { x: 96, hi: 42, lo: 72, o: 68, c: 48, bull: true, label: '2' },
          { x: 136, hi: 24, lo: 54, o: 50, c: 30, bull: true, label: '3' },
          { x: 174, hi: 16, lo: 38, o: 30, c: 20, bull: true, label: 'Go' }
        );
      } else {
        candles.push(
          { x: 56, hi: 20, lo: 50, o: 26, c: 44, bull: false, label: '1' },
          { x: 96, hi: 38, lo: 68, o: 42, c: 62, bull: false, label: '2' },
          { x: 136, hi: 56, lo: 86, o: 60, c: 80, bull: false, label: '3' },
          { x: 174, hi: 72, lo: 94, o: 78, c: 90, bull: false, label: 'Go' }
        );
      }
    } else if (nameLower.includes('three methods') || nameLower.includes('window') || nameLower.includes('tasuki') || nameLower.includes('side by side')) {
      if (isBull) {
        candles.push(
          { x: 46, hi: 44, lo: 90, o: 84, c: 50, bull: true, label: 'Imp' },
          { x: 80, hi: 48, lo: 70, o: 52, c: 64, bull: false },
          { x: 110, hi: 54, lo: 76, o: 58, c: 70, bull: false },
          { x: 140, hi: 58, lo: 80, o: 62, c: 74, bull: false },
          { x: 174, hi: 20, lo: 72, o: 68, c: 24, bull: true, label: 'BO+' }
        );
      } else {
        candles.push(
          { x: 46, hi: 20, lo: 66, o: 26, c: 60, bull: false, label: 'Imp' },
          { x: 80, hi: 42, lo: 64, o: 58, c: 46, bull: true },
          { x: 110, hi: 36, lo: 58, o: 52, c: 40, bull: true },
          { x: 140, hi: 30, lo: 52, o: 46, c: 34, bull: true },
          { x: 174, hi: 38, lo: 92, o: 42, c: 86, bull: false, label: 'BO-' }
        );
      }
    } else if (isBull) {
      candles.push(
        { x: 54, hi: 24, lo: 72, o: 30, c: 66, bull: false, label: 'C1' },
        { x: 92, hi: 42, lo: 86, o: 54, c: 78, bull: false, label: 'C2' },
        { x: 130, hi: 28, lo: 82, o: 76, c: 34, bull: true, label: 'C3' },
        { x: 168, hi: 18, lo: 48, o: 40, c: 22, bull: true, label: 'Go' }
      );
    } else {
      candles.push(
        { x: 54, hi: 40, lo: 88, o: 80, c: 46, bull: true, label: 'C1' },
        { x: 92, hi: 24, lo: 70, o: 56, c: 32, bull: true, label: 'C2' },
        { x: 130, hi: 26, lo: 82, o: 34, c: 76, bull: false, label: 'C3' },
        { x: 168, hi: 64, lo: 96, o: 72, c: 90, bull: false, label: 'Go' }
      );
    }

    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        {renderMiniCandles(candles, candles.length >= 5 ? 12 : 15)}
        <line x1="188" y1={isBull ? 20 : 92} x2="244" y2={isBull ? 20 : 92} stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
        <line x1="188" y1={isBull ? 92 : 20} x2="244" y2={isBull ? 92 : 20} stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
        <text x="202" y={isBull ? 17 : 89} fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
        <text x="202" y={isBull ? 89 : 17} fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
      </svg>
    );
  }

  // Chart Reversal / Formation / Price Action / Channel (#1 - #24)
  if (id === 'HEAD_AND_SHOULDERS_TOP') {
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="24" y1="66" x2="188" y2="66" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline points="22,86 48,42 74,66 106,18 138,66 162,44 182,66 214,96" fill="none" stroke="#A78BFA" strokeWidth="2" />
        <text x="42" y="36" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">LS</text>
        <text x="96" y="13" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">Head</text>
        <text x="156" y="38" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">RS</text>
        <text x="216" y="96" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
      </svg>
    );
  }
  if (id === 'INVERSE_HEAD_AND_SHOULDERS') {
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="24" y1="44" x2="188" y2="44" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline points="22,24 48,68 74,44 106,92 138,44 162,66 182,44 214,16" fill="none" stroke="#A78BFA" strokeWidth="2" />
        <text x="42" y="80" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">LS</text>
        <text x="96" y="104" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">Head</text>
        <text x="156" y="78" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">RS</text>
        <text x="216" y="18" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
      </svg>
    );
  }
  if (id === 'DOUBLE_TOP' || id === 'TRIPLE_TOP') {
    const isTriple = id === 'TRIPLE_TOP';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="24" y1="26" x2="176" y2="26" stroke="#38BDF8" strokeWidth="1.4" strokeDasharray="4 3" />
        <line x1="24" y1="64" x2="192" y2="64" stroke="#F59E0B" strokeWidth="1.6" />
        <polyline
          points={isTriple ? '24,84 52,26 80,64 108,26 136,64 162,26 184,64 218,96' : '24,84 60,26 100,64 142,26 178,64 218,96'}
          fill="none"
          stroke="#A78BFA"
          strokeWidth="2"
        />
        <text x="48" y="19" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">T1</text>
        <text x={isTriple ? 104 : 138} y="19" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">T2</text>
        {isTriple && <text x="156" y="19" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">T3</text>}
        <text x="196" y="61" fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">Neckline</text>
        <text x="220" y="96" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
      </svg>
    );
  }
  if (id === 'DOUBLE_BOTTOM') {
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="24" y1="46" x2="192" y2="46" stroke="#38BDF8" strokeWidth="1.6" />
        <line x1="24" y1="84" x2="176" y2="84" stroke="#F59E0B" strokeWidth="1.4" strokeDasharray="4 3" />
        <polyline points="24,24 60,84 100,46 142,84 178,46 218,16" fill="none" stroke="#A78BFA" strokeWidth="2" />
        <text x="54" y="96" fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">B1</text>
        <text x="136" y="96" fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">B2</text>
        <text x="196" y="43" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">Neckline</text>
        <text x="220" y="18" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
      </svg>
    );
  }
  if (id === 'ASCENDING_TRIANGLE') {
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="28" y1="36" x2="188" y2="36" stroke="#38BDF8" strokeWidth="1.7" />
        <line x1="28" y1="86" x2="174" y2="38" stroke="#F59E0B" strokeWidth="1.6" strokeDasharray="4 3" />
        <polyline points="32,84 62,36 92,66 122,36 148,48 172,36 214,14" fill="none" stroke="#A78BFA" strokeWidth="2" />
        <circle cx="172" cy="36" r="3.4" fill="#10B981" />
        <text x="178" y="31" fill="#7DD3FC" fontSize="8" fontFamily="JetBrains Mono, monospace">Break</text>
        <text x="216" y="17" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
      </svg>
    );
  }
  if (id === 'SYMMETRICAL_TRIANGLE') {
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="28" y1="22" x2="182" y2="54" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
        <line x1="28" y1="86" x2="182" y2="54" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline points="30,84 58,28 88,74 118,38 144,62 172,54" fill="none" stroke="#A78BFA" strokeWidth="2" />
        <polyline points="172,54 216,20" fill="none" stroke="#10B981" strokeWidth="1.6" strokeDasharray="3 3" />
        <polyline points="172,54 216,88" fill="none" stroke="#EF4444" strokeWidth="1.6" strokeDasharray="3 3" />
        <text x="218" y="23" fill="#34D399" fontSize="8" fontFamily="JetBrains Mono, monospace">BO+</text>
        <text x="218" y="90" fill="#FDA4AF" fontSize="8" fontFamily="JetBrains Mono, monospace">BO-</text>
      </svg>
    );
  }
  if (id === 'DIAMOND_TOP' || id === 'DIAMOND_BOTTOM') {
    const bullDiam = id === 'DIAMOND_BOTTOM';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <polygon points="36,54 104,20 172,54 104,88" fill="#1E293B" fillOpacity="0.3" stroke="#38BDF8" strokeWidth="1.4" strokeDasharray="4 3" />
        <polyline points="20,54 54,44 82,74 104,22 132,76 168,54 214,22" fill="none" stroke="#A78BFA" strokeWidth="1.9" opacity={bullDiam ? 1 : 0} />
        {!bullDiam && (
          <polyline points="20,54 54,66 82,34 104,86 132,34 168,54 214,88" fill="none" stroke="#A78BFA" strokeWidth="1.9" />
        )}
        <text x="24" y="102" fill="#94A3B8" fontSize="8" fontFamily="JetBrains Mono, monospace">Melebar lalu Menyempit (Diamond)</text>
      </svg>
    );
  }
  if (id === 'BROADENING_TOP' || id === 'BROADENING_BOTTOM') {
    const bullBroad = id === 'BROADENING_BOTTOM';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="36" y1="44" x2="178" y2="18" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
        <line x1="36" y1="64" x2="178" y2="90" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline
          points={bullBroad ? '24,64 56,42 86,74 122,28 158,86 216,22' : '24,44 56,66 86,34 122,80 158,22 216,86'}
          fill="none"
          stroke="#A78BFA"
          strokeWidth="2"
        />
        <text x="24" y="102" fill="#94A3B8" fontSize="8" fontFamily="JetBrains Mono, monospace">Megaphone Broadening</text>
      </svg>
    );
  }
  if (id === 'V_BOTTOM_REVERSAL' || id === 'V_TOP_REVERSAL') {
    const bullV = id === 'V_BOTTOM_REVERSAL';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="24" y1="54" x2="220" y2="54" stroke="#38BDF8" strokeWidth="1.2" strokeDasharray="4 3" />
        <polyline
          points={bullV ? '24,22 72,54 118,92 162,54 216,20' : '24,88 72,54 118,18 162,54 216,90'}
          fill="none"
          stroke="#A78BFA"
          strokeWidth="2.2"
        />
        <circle cx="118" cy={bullV ? 92 : 18} r="3.6" fill={dirColor} />
        <text x="108" y={bullV ? 104 : 13} fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">V-Pivot</text>
      </svg>
    );
  }
  if (id === 'PIPE_TOP' || id === 'PIPE_BOTTOM' || id === 'ISLAND_REVERSAL_TOP' || id === 'ISLAND_REVERSAL_BOTTOM') {
    const isIsland = id.startsWith('ISLAND');
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        {isIsland && (
          <rect x="96" y={isBull ? 66 : 16} width="54" height="26" rx="4" fill="#1E293B" fillOpacity="0.45" stroke="#F59E0B" strokeDasharray="3 3" />
        )}
        {renderMiniCandles(
          isBull
            ? [
                { x: 44, hi: 22, lo: 60, o: 28, c: 54, bull: false },
                { x: 74, hi: 38, lo: 72, o: 42, c: 68, bull: false },
                { x: 112, hi: 64, lo: 96, o: 68, c: 90, bull: false, label: isIsland ? 'Gap' : 'P1' },
                { x: 136, hi: 54, lo: 96, o: 90, c: 58, bull: true, label: isIsland ? 'Isl' : 'P2' },
                { x: 174, hi: 22, lo: 58, o: 52, c: 28, bull: true, label: 'Go' },
              ]
            : [
                { x: 44, hi: 50, lo: 88, o: 82, c: 56, bull: true },
                { x: 74, hi: 36, lo: 70, o: 66, c: 40, bull: true },
                { x: 112, hi: 16, lo: 48, o: 44, c: 20, bull: true, label: isIsland ? 'Gap' : 'P1' },
                { x: 136, hi: 16, lo: 56, o: 22, c: 52, bull: false, label: isIsland ? 'Isl' : 'P2' },
                { x: 174, hi: 50, lo: 88, o: 56, c: 82, bull: false, label: 'Go' },
              ],
          13
        )}
      </svg>
    );
  }
  if (id === 'BUMP_AND_RUN_TOP' || id === 'BUMP_AND_RUN_BOTTOM') {
    const bullBar = id === 'BUMP_AND_RUN_BOTTOM';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="22" y1={bullBar ? 24 : 84} x2="210" y2={bullBar ? 62 : 46} stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline
          points={bullBar ? '24,26 70,38 104,54 128,88 154,60 176,54 218,18' : '24,84 70,72 104,56 128,20 154,50 176,56 218,92'}
          fill="none"
          stroke="#A78BFA"
          strokeWidth="2"
        />
        <text x="116" y={bullBar ? 100 : 14} fill="#FCD34D" fontSize="8" fontFamily="JetBrains Mono, monospace">Bump</text>
        <text x="184" y={bullBar ? 42 : 70} fill="#34D399" fontSize="8" fontFamily="JetBrains Mono, monospace">Run</text>
      </svg>
    );
  }
  if (id === 'ONE_TWO_THREE_TOP' || id === 'ONE_TWO_THREE_BOTTOM') {
    const bull123 = id === 'ONE_TWO_THREE_BOTTOM';
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="88" y1={bull123 ? 46 : 64} x2="200" y2={bull123 ? 46 : 64} stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline
          points={bull123 ? '24,22 64,86 104,46 144,72 174,46 214,18' : '24,88 64,22 104,64 144,36 174,64 214,92'}
          fill="none"
          stroke="#A78BFA"
          strokeWidth="2"
        />
        <text x="60" y={bull123 ? 98 : 16} fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">1</text>
        <text x="100" y={bull123 ? 40 : 76} fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">2</text>
        <text x="140" y={bull123 ? 84 : 30} fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">3</text>
      </svg>
    );
  }
  if (pat.category === 'CHANNEL') {
    const up = id === 'ASCENDING_CHANNEL';
    const down = id === 'DESCENDING_CHANNEL';
    const y1Top = up ? 52 : down ? 20 : 32;
    const y2Top = up ? 24 : down ? 50 : 32;
    const y1Bot = y1Top + 34;
    const y2Bot = y2Top + 34;
    return (
      <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
        <line x1="26" y1={y1Top} x2="188" y2={y2Top} stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
        <line x1="26" y1={y1Bot} x2="188" y2={y2Bot} stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline
          points={`30,${(y1Top + y1Bot) / 2} 66,${(y1Top * 0.7 + y2Top * 0.3)} 104,${(y1Bot * 0.5 + y2Bot * 0.5)} 144,${(y1Top * 0.25 + y2Top * 0.75)} 180,${y2Bot} 220,${up ? 20 : down ? 90 : 22}`}
          fill="none"
          stroke="#A78BFA"
          strokeWidth="2"
        />
        <text x="24" y="102" fill="#94A3B8" fontSize="8" fontFamily="JetBrains Mono, monospace">Channel Bounce / Breakout</text>
      </svg>
    );
  }

  // Rectangle / generic horizontal consolidation schematic
  return (
    <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
      <line x1="24" y1="34" x2="184" y2="34" stroke="#38BDF8" strokeWidth="1.4" strokeDasharray="4 3" />
      <line x1="24" y1="74" x2="184" y2="74" stroke="#F59E0B" strokeWidth="1.4" strokeDasharray="4 3" />
      {isBull ? (
        <polyline points="26,82 58,36 92,72 128,36 162,70 184,34 220,16" fill="none" stroke="#A78BFA" strokeWidth="2" />
      ) : isNeutral ? (
        <>
          <polyline points="26,56 60,36 96,72 132,36 168,72" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <polyline points="168,72 184,34 220,16" fill="none" stroke="#10B981" strokeWidth="1.5" strokeDasharray="3 3" />
          <polyline points="168,72 184,74 220,94" fill="none" stroke="#EF4444" strokeWidth="1.5" strokeDasharray="3 3" />
        </>
      ) : (
        <polyline points="26,28 58,72 92,36 128,72 162,38 184,74 220,94" fill="none" stroke="#A78BFA" strokeWidth="2" />
      )}
      <circle cx="184" cy={isBull ? 34 : isNeutral ? 54 : 74} r="3.4" fill={dirColor} />
      <text x="190" y="22" fill="#34D399" fontSize="8" fontFamily="JetBrains Mono, monospace">Target Proyeksi</text>
      <text x="24" y="102" fill="#94A3B8" fontSize="8" fontFamily="JetBrains Mono, monospace">Breakout Struktur · R:R Terukur</text>
    </svg>
  );
}

function renderPatternSchematic(pat: PatternCatalogItem) {
  const bg = '#090D14';
  switch (pat.id) {
    case 'BEARISH_FLAG':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="18" x2="72" y2="76" stroke="#A78BFA" strokeWidth="2.2" />
          <line x1="72" y1="60" x2="152" y2="38" stroke="#38BDF8" strokeWidth="1.4" strokeDasharray="4 3" />
          <line x1="72" y1="76" x2="152" y2="54" stroke="#F59E0B" strokeWidth="1.6" />
          <polyline points="72,76 92,55 112,66 132,45 152,54" fill="none" stroke="#94A3B8" strokeWidth="1.5" />
          <polyline points="152,54 198,96" fill="none" stroke="#EF4444" strokeWidth="2" strokeDasharray="4 2" />
          <line x1="152" y1="36" x2="238" y2="36" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="152" y1="96" x2="238" y2="96" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="28" cy="18" r="3" fill="#A78BFA" />
          <circle cx="72" cy="76" r="3" fill="#A78BFA" />
          <circle cx="152" cy="54" r="3.5" fill="#F59E0B" />
          <circle cx="198" cy="96" r="3.5" fill="#10B981" />
          <text x="18" y="16" fill="#DDD6FE" fontSize="9" fontFamily="JetBrains Mono, monospace">A</text>
          <text x="64" y="88" fill="#DDD6FE" fontSize="9" fontFamily="JetBrains Mono, monospace">B</text>
          <text x="155" y="49" fill="#FCD34D" fontSize="9" fontFamily="JetBrains Mono, monospace">Break</text>
          <text x="204" y="99" fill="#34D399" fontSize="9" fontFamily="JetBrains Mono, monospace">TP (CD=AB)</text>
          <text x="204" y="33" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'THREE_VALLEYS_ABCD':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="22" y1="74" x2="178" y2="74" stroke="#F59E0B" strokeWidth="1.6" strokeDasharray="4 3" />
          <polyline points="24,42 46,74 70,48 94,74 118,52 142,84 196,24" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="138" y1="94" x2="240" y2="94" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="142" y1="24" x2="240" y2="24" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="46" cy="74" r="2.8" fill="#F59E0B" />
          <circle cx="94" cy="74" r="2.8" fill="#F59E0B" />
          <circle cx="142" cy="84" r="3.4" fill="#38BDF8" />
          <circle cx="196" cy="24" r="3.4" fill="#10B981" />
          <text x="41" y="67" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">L1</text>
          <text x="89" y="67" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">L2</text>
          <text x="134" y="96" fill="#7DD3FC" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C (Sweep)</text>
          <text x="202" y="22" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">D (AB=CD)</text>
          <text x="210" y="91" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BEARISH_CUP_HANDLE':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <path d="M 28 66 Q 78 14 128 66" fill="none" stroke="#A78BFA" strokeWidth="2.1" />
          <polyline points="128,66 144,48 162,66" fill="none" stroke="#38BDF8" strokeWidth="1.8" />
          <line x1="22" y1="66" x2="188" y2="66" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />
          <line x1="162" y1="66" x2="196" y2="98" stroke="#EF4444" strokeWidth="2" strokeDasharray="4 2" />
          <line x1="138" y1="45" x2="240" y2="45" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="162" y1="98" x2="240" y2="98" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="78" cy="40" r="2.8" fill="#A78BFA" />
          <circle cx="144" cy="48" r="2.8" fill="#38BDF8" />
          <circle cx="162" cy="66" r="3.4" fill="#F59E0B" />
          <text x="64" y="25" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Cup</text>
          <text x="142" y="41" fill="#7DD3FC" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Handle</text>
          <text x="200" y="95" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP (100%)</text>
          <text x="202" y="42" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BEARISH_BAT':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="24,22 64,86 102,48 138,76 176,28" fill="none" stroke="#A78BFA" strokeWidth="2.1" />
          <polyline points="176,28 214,86" fill="none" stroke="#EF4444" strokeWidth="1.8" strokeDasharray="4 2" />
          <line x1="170" y1="16" x2="242" y2="16" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="176" y1="86" x2="242" y2="86" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="24" cy="22" r="2.8" fill="#A78BFA" />
          <circle cx="64" cy="86" r="2.8" fill="#A78BFA" />
          <circle cx="102" cy="48" r="2.8" fill="#A78BFA" />
          <circle cx="138" cy="76" r="2.8" fill="#A78BFA" />
          <circle cx="176" cy="28" r="3.6" fill="#F59E0B" />
          <text x="15" y="20" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">X</text>
          <text x="58" y="98" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">A</text>
          <text x="99" y="41" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">B</text>
          <text x="135" y="90" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C</text>
          <text x="166" y="25" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">D(.886)</text>
          <text x="218" y="84" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
          <text x="218" y="14" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BULLISH_CRAB':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="24,62 66,22 104,48 136,28 176,88" fill="none" stroke="#A78BFA" strokeWidth="2.1" />
          <polyline points="176,88 216,32" fill="none" stroke="#10B981" strokeWidth="1.9" strokeDasharray="4 2" />
          <line x1="170" y1="98" x2="242" y2="98" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="176" y1="32" x2="242" y2="32" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="24" cy="62" r="2.8" fill="#A78BFA" />
          <circle cx="66" cy="22" r="2.8" fill="#A78BFA" />
          <circle cx="104" cy="48" r="2.8" fill="#A78BFA" />
          <circle cx="136" cy="28" r="2.8" fill="#A78BFA" />
          <circle cx="176" cy="88" r="3.6" fill="#10B981" />
          <text x="15" y="65" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">X</text>
          <text x="63" y="16" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">A</text>
          <text x="101" y="61" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">B</text>
          <text x="134" y="21" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C</text>
          <text x="148" y="92" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">D(1.618)</text>
          <text x="219" y="30" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
          <text x="219" y="95" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'FALLING_WEDGE':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="22" x2="174" y2="62" stroke="#38BDF8" strokeWidth="1.7" strokeDasharray="4 3" />
          <line x1="28" y1="54" x2="174" y2="76" stroke="#F59E0B" strokeWidth="1.6" />
          <polyline points="34,26 56,58 84,37 110,66 138,52 162,72 174,56 210,22" fill="none" stroke="#A78BFA" strokeWidth="1.9" />
          <line x1="162" y1="86" x2="242" y2="86" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="174" y1="22" x2="242" y2="22" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="170" cy="60" r="3.4" fill="#38BDF8" />
          <circle cx="210" cy="22" r="3.4" fill="#10B981" />
          <text x="156" y="47" fill="#7DD3FC" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Break</text>
          <text x="214" y="20" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">T2/T1</text>
          <text x="216" y="83" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BULLISH_CUP':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <path d="M 32 48 Q 98 104 164 48" fill="none" stroke="#A78BFA" strokeWidth="2.1" />
          <line x1="24" y1="48" x2="188" y2="48" stroke="#38BDF8" strokeWidth="1.6" strokeDasharray="4 3" />
          <line x1="164" y1="48" x2="206" y2="18" stroke="#10B981" strokeWidth="2" strokeDasharray="4 2" />
          <line x1="158" y1="84" x2="242" y2="84" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="164" y1="18" x2="242" y2="18" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="164" cy="48" r="3.4" fill="#38BDF8" />
          <circle cx="206" cy="18" r="3.4" fill="#10B981" />
          <text x="82" y="92" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Dasar Membulat</text>
          <text x="148" y="41" fill="#7DD3FC" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Break</text>
          <text x="214" y="16" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
          <text x="214" y="81" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BULLISH_WOLFE_WAVE':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="24,64 60,34 94,74 132,48 166,86" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="24" y1="64" x2="178" y2="88" stroke="#F59E0B" strokeWidth="1.3" strokeDasharray="4 3" />
          <line x1="24" y1="64" x2="226" y2="28" stroke="#34D399" strokeWidth="1.5" strokeDasharray="4 3" />
          <line x1="166" y1="86" x2="216" y2="30" stroke="#10B981" strokeWidth="1.9" strokeDasharray="4 2" />
          <line x1="158" y1="98" x2="242" y2="98" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="24" cy="64" r="2.8" fill="#A78BFA" />
          <circle cx="60" cy="34" r="2.8" fill="#A78BFA" />
          <circle cx="94" cy="74" r="2.8" fill="#A78BFA" />
          <circle cx="132" cy="48" r="2.8" fill="#A78BFA" />
          <circle cx="166" cy="86" r="3.6" fill="#10B981" />
          <circle cx="216" cy="30" r="3.4" fill="#34D399" />
          <text x="16" y="61" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">1</text>
          <text x="57" y="28" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">2</text>
          <text x="91" y="88" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">3</text>
          <text x="129" y="42" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">4</text>
          <text x="158" y="96" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">5 (Zone)</text>
          <text x="219" y="26" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">6 (TP)</text>
        </svg>
      );
    case 'RISING_WEDGE':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="54" x2="174" y2="30" stroke="#38BDF8" strokeWidth="1.6" strokeDasharray="4 3" />
          <line x1="28" y1="86" x2="174" y2="46" stroke="#F59E0B" strokeWidth="1.7" />
          <polyline points="34,82 58,48 86,68 114,38 142,54 166,34 174,52 212,92" fill="none" stroke="#A78BFA" strokeWidth="1.9" />
          <line x1="162" y1="22" x2="242" y2="22" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="174" y1="92" x2="242" y2="92" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="172" cy="50" r="3.4" fill="#F59E0B" />
          <circle cx="212" cy="92" r="3.4" fill="#10B981" />
          <text x="155" y="64" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Break</text>
          <text x="216" y="90" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
          <text x="216" y="19" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BULLISH_FLAG':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="92" x2="72" y2="34" stroke="#A78BFA" strokeWidth="2.2" />
          <line x1="72" y1="34" x2="152" y2="56" stroke="#38BDF8" strokeWidth="1.6" />
          <line x1="72" y1="50" x2="152" y2="72" stroke="#F59E0B" strokeWidth="1.4" strokeDasharray="4 3" />
          <polyline points="72,34 92,55 112,44 132,65 152,56" fill="none" stroke="#94A3B8" strokeWidth="1.5" />
          <polyline points="152,56 198,16" fill="none" stroke="#10B981" strokeWidth="2" strokeDasharray="4 2" />
          <line x1="152" y1="76" x2="238" y2="76" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="152" y1="16" x2="238" y2="16" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="28" cy="92" r="3" fill="#A78BFA" />
          <circle cx="72" cy="34" r="3" fill="#A78BFA" />
          <circle cx="152" cy="56" r="3.5" fill="#38BDF8" />
          <circle cx="198" cy="16" r="3.5" fill="#10B981" />
          <text x="18" y="96" fill="#DDD6FE" fontSize="9" fontFamily="JetBrains Mono, monospace">A</text>
          <text x="64" y="28" fill="#DDD6FE" fontSize="9" fontFamily="JetBrains Mono, monospace">B</text>
          <text x="155" y="67" fill="#7DD3FC" fontSize="9" fontFamily="JetBrains Mono, monospace">Break</text>
          <text x="204" y="19" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP (AB=CD)</text>
          <text x="204" y="73" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BULLISH_DRAGON':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="24,24 68,84 106,54 142,84 174,48 214,24" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="24" y1="24" x2="188" y2="62" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
          <line x1="142" y1="94" x2="240" y2="94" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="168" y1="24" x2="240" y2="24" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="24" cy="24" r="2.8" fill="#A78BFA" />
          <circle cx="68" cy="84" r="2.8" fill="#A78BFA" />
          <circle cx="106" cy="54" r="2.8" fill="#A78BFA" />
          <circle cx="142" cy="84" r="2.8" fill="#A78BFA" />
          <circle cx="174" cy="48" r="3.4" fill="#38BDF8" />
          <text x="16" y="18" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Head</text>
          <text x="56" y="96" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">Paw1</text>
          <text x="97" y="48" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">Hump</text>
          <text x="134" y="96" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono, monospace">Paw2</text>
          <text x="216" y="21" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Tail</text>
        </svg>
      );
    case 'THREE_INSIDE_DOWN':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="24,86 58,64" fill="none" stroke="#94A3B8" strokeWidth="1.5" strokeDasharray="3 3" />
          {/* C1 bullish */}
          <line x1="82" y1="24" x2="82" y2="76" stroke="#10B981" strokeWidth="1.4" />
          <rect x="74" y="30" width="16" height="40" fill="#10B981" rx="1.5" />
          {/* C2 bearish inside C1 */}
          <line x1="112" y1="34" x2="112" y2="62" stroke="#EF4444" strokeWidth="1.4" />
          <rect x="104" y="38" width="16" height="20" fill="#EF4444" rx="1.5" />
          {/* C3 bearish closes below C1 open */}
          <line x1="142" y1="42" x2="142" y2="94" stroke="#EF4444" strokeWidth="1.4" />
          <rect x="134" y="46" width="16" height="40" fill="#EF4444" rx="1.5" />
          <line x1="74" y1="22" x2="236" y2="22" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="142" y1="96" x2="236" y2="96" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <text x="77" y="18" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C1</text>
          <text x="107" y="32" fill="#FDA4AF" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C2</text>
          <text x="137" y="39" fill="#FDA4AF" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C3</text>
          <text x="195" y="19" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL (C1 Hi)</text>
          <text x="188" y="93" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP (1:2+)</text>
        </svg>
      );
    case 'TRIPLE_BOTTOM':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="22" y1="54" x2="184" y2="54" stroke="#38BDF8" strokeWidth="1.6" strokeDasharray="4 3" />
          <line x1="28" y1="84" x2="168" y2="84" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />
          <polyline points="24,32 48,84 74,54 100,84 126,54 152,84 176,54 208,22" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="170" y1="68" x2="242" y2="68" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="176" y1="22" x2="242" y2="22" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="48" cy="84" r="2.8" fill="#F59E0B" />
          <circle cx="100" cy="84" r="2.8" fill="#F59E0B" />
          <circle cx="152" cy="84" r="2.8" fill="#F59E0B" />
          <circle cx="176" cy="54" r="3.4" fill="#38BDF8" />
          <text x="43" y="96" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">B1</text>
          <text x="95" y="96" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">B2</text>
          <text x="147" y="96" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">B3</text>
          <text x="212" y="19" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
          <text x="212" y="65" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BEARISH_WOLFE_WAVE':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <polyline points="24,46 60,76 94,36 132,62 166,24" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="24" y1="46" x2="178" y2="22" stroke="#F59E0B" strokeWidth="1.3" strokeDasharray="4 3" />
          <line x1="24" y1="46" x2="226" y2="82" stroke="#34D399" strokeWidth="1.5" strokeDasharray="4 3" />
          <line x1="166" y1="24" x2="216" y2="80" stroke="#EF4444" strokeWidth="1.9" strokeDasharray="4 2" />
          <line x1="158" y1="14" x2="242" y2="14" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="24" cy="46" r="2.8" fill="#A78BFA" />
          <circle cx="60" cy="76" r="2.8" fill="#A78BFA" />
          <circle cx="94" cy="36" r="2.8" fill="#A78BFA" />
          <circle cx="132" cy="62" r="2.8" fill="#A78BFA" />
          <circle cx="166" cy="24" r="3.6" fill="#F59E0B" />
          <circle cx="216" cy="80" r="3.4" fill="#34D399" />
          <text x="16" y="42" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">1</text>
          <text x="57" y="90" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">2</text>
          <text x="91" y="29" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">3</text>
          <text x="129" y="75" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">4</text>
          <text x="152" y="19" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">5 (Short)</text>
          <text x="219" y="88" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">6 (TP)</text>
        </svg>
      );
    case 'THREE_VALLEYS_RIVER':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="38" x2="152" y2="62" stroke="#38BDF8" strokeWidth="1.5" strokeDasharray="4 3" />
          <polyline points="28,74 50,84 74,50 96,84 118,58 136,84 176,30 212,92" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="168" y1="20" x2="240" y2="20" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="176" y1="92" x2="240" y2="92" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="50" cy="84" r="2.6" fill="#A78BFA" />
          <circle cx="96" cy="84" r="2.6" fill="#A78BFA" />
          <circle cx="136" cy="84" r="2.6" fill="#A78BFA" />
          <circle cx="176" cy="30" r="3.5" fill="#F59E0B" />
          <circle cx="212" cy="92" r="3.4" fill="#10B981" />
          <text x="164" y="25" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C (Short)</text>
          <text x="215" y="96" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">D (River)</text>
          <text x="215" y="17" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'DESCENDING_TRIANGLE':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="22" x2="168" y2="64" stroke="#38BDF8" strokeWidth="1.6" strokeDasharray="4 3" />
          <line x1="28" y1="64" x2="188" y2="64" stroke="#F59E0B" strokeWidth="1.7" />
          <polyline points="32,24 58,64 88,42 114,64 142,56 168,64 204,96" fill="none" stroke="#A78BFA" strokeWidth="2" />
          <line x1="142" y1="42" x2="240" y2="42" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="168" y1="96" x2="240" y2="96" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="168" cy="64" r="3.5" fill="#F59E0B" />
          <circle cx="204" cy="96" r="3.4" fill="#10B981" />
          <text x="160" y="76" fill="#FCD34D" fontSize="8.5" fontFamily="JetBrains Mono, monospace">Break</text>
          <text x="208" y="94" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">TP</text>
          <text x="208" y="39" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    case 'BULL_PENNANT':
      return (
        <svg viewBox="0 0 260 110" className="w-full h-28 rounded-lg border border-slate-800/80" style={{ background: bg }}>
          <line x1="28" y1="92" x2="72" y2="34" stroke="#A78BFA" strokeWidth="2.2" />
          <line x1="72" y1="34" x2="152" y2="52" stroke="#38BDF8" strokeWidth="1.6" />
          <line x1="72" y1="66" x2="152" y2="52" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 3" />
          <polyline points="72,34 94,61 116,42 136,56 152,52 198,16" fill="none" stroke="#10B981" strokeWidth="1.9" strokeDasharray="4 2" />
          <line x1="152" y1="72" x2="240" y2="72" stroke="#EA580C" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="152" y1="16" x2="240" y2="16" stroke="#10B981" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="28" cy="92" r="3" fill="#A78BFA" />
          <circle cx="72" cy="34" r="3" fill="#A78BFA" />
          <circle cx="152" cy="52" r="3.5" fill="#38BDF8" />
          <circle cx="198" cy="16" r="3.4" fill="#10B981" />
          <text x="18" y="96" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">A</text>
          <text x="64" y="28" fill="#DDD6FE" fontSize="8.5" fontFamily="JetBrains Mono, monospace">B</text>
          <text x="155" y="61" fill="#7DD3FC" fontSize="8.5" fontFamily="JetBrains Mono, monospace">C (Break)</text>
          <text x="204" y="19" fill="#34D399" fontSize="8.5" fontFamily="JetBrains Mono, monospace">D (AB=CD)</text>
          <text x="204" y="69" fill="#FB923C" fontSize="8.5" fontFamily="JetBrains Mono, monospace">SL</text>
        </svg>
      );
    default:
      return renderWorkbookSchematic(pat);
  }
}

export const PatternGuide: React.FC<PatternGuideProps> = ({
  config,
  onTogglePattern,
  onUpdatePatterns,
  onGoToTerminal,
}) => {
  const [biasFilter, setBiasFilter] = useState<GuideBiasFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<GuideCategoryFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [togglingId, setTogglingId] = useState<PatternId | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const eff = getEffectiveConfig(config);

  const counts = useMemo(() => {
    const buy = PATTERN_CATALOG.filter((p) => p.bias === 'BUY').length;
    const sell = PATTERN_CATALOG.filter((p) => p.bias === 'SELL').length;
    const netral = PATTERN_CATALOG.filter((p) => p.bias === 'NETRAL').length;
    const vol = PATTERN_CATALOG.filter((p) => p.usesVolume).length;
    const workbook = PATTERN_CATALOG.filter((p) => p.sourcePack === 'WORKBOOK_100').length;
    return { buy, sell, netral, vol, workbook };
  }, []);

  const categoryOptions = useMemo(() => {
    const entries: { id: GuideCategoryFilter; label: string }[] = [
      { id: 'ALL', label: `Semua Kategori (${PATTERN_CATALOG.length})` },
      { id: 'WORKBOOK_100', label: `PDF 100 Pola Workbook (${counts.workbook})` },
    ];
    (Object.keys(PATTERN_CATEGORY_LABELS) as PatternCategory[]).forEach((cat) => {
      const cnt = PATTERN_CATALOG.filter((p) => p.category === cat).length;
      if (cnt > 0) {
        entries.push({ id: cat, label: `${PATTERN_CATEGORY_LABELS[cat]} (${cnt})` });
      }
    });
    return entries;
  }, [counts.workbook]);

  const filteredPatterns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PATTERN_CATALOG.filter((p) => {
      if (categoryFilter === 'WORKBOOK_100' && p.sourcePack !== 'WORKBOOK_100') return false;
      if (categoryFilter !== 'ALL' && categoryFilter !== 'WORKBOOK_100' && p.category !== categoryFilter) return false;
      if (biasFilter === 'BUY' && p.bias !== 'BUY') return false;
      if (biasFilter === 'SELL' && p.bias !== 'SELL') return false;
      if (biasFilter === 'NETRAL' && p.bias !== 'NETRAL') return false;
      if (biasFilter === 'VOLUME' && !p.usesVolume) return false;
      if (q) {
        const hay = `${p.name} ${p.videoRef} ${p.entryRule} ${p.clipNote} ${p.id} ${p.workbookNumber ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [biasFilter, categoryFilter, searchQuery]);

  const handleToggle = async (id: PatternId) => {
    const isActive = eff.enabledPatterns.includes(id);
    if (isActive && eff.enabledPatterns.length <= 1) return;
    setTogglingId(id);
    try {
      await onTogglePattern(id);
    } finally {
      setTogglingId(null);
    }
  };

  const handleBulkActivate = async (ids: PatternId[]) => {
    if (!onUpdatePatterns || ids.length === 0) return;
    setBulkSaving(true);
    try {
      const merged = Array.from(new Set([...eff.enabledPatterns, ...ids]));
      await onUpdatePatterns(merged);
    } finally {
      setBulkSaving(false);
    }
  };

  const handleActivateOnlyFiltered = async () => {
    if (!onUpdatePatterns || filteredPatterns.length === 0) return;
    setBulkSaving(true);
    try {
      await onUpdatePatterns(filteredPatterns.map((p) => p.id));
    } finally {
      setBulkSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Dual PDF References */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-base font-semibold text-slate-100">
              Panduan {PATTERN_CATALOG.length} Pola Strategi Trading (100 Workbook + 21 Video)
            </h2>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Menggabungkan seluruh 100 pola dari PDF Workbook Teknikal (Chart Pattern, Candlestick, Harmonik, Wave/Swing, &amp; Wyckoff) bersama 17 pola strategi 21 Video. Aktifkan atau nonaktifkan pola langsung dari kartu di bawah.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/assets/aistudio/100_pola_workbook_final_353b1038.pdf"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Buka PDF Workbook (100 Pola)
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href="/assets/aistudio/21-videoTrading---main_5d1f80a0.pdf"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-800 hover:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-slate-400" />
            PDF 21 Video (17 Pola)
            <ExternalLink className="w-3 h-3 text-slate-500" />
          </a>
          <button
            type="button"
            onClick={onGoToTerminal}
            className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-800 hover:border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            Kembali ke Terminal
          </button>
        </div>
      </section>

      {/* Filter & Search Bar */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama pola, #nomor, atau aturan..."
                className="w-full pl-8 pr-8 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 focus:border-amber-500/60 rounded-lg text-slate-200 placeholder:text-slate-500 outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  title="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as GuideCategoryFilter)}
              className="px-3 py-1.5 text-xs bg-[#0B0F17] border border-slate-800 focus:border-amber-500/60 rounded-lg text-slate-200 outline-none cursor-pointer"
            >
              {categoryOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-slate-400">
            <span>
              Menampilkan <strong className="text-slate-200">{filteredPatterns.length}</strong> · Aktif:{' '}
              <strong className="text-amber-300">
                {eff.enabledPatterns.length}/{PATTERN_CATALOG.length}
              </strong>{' '}
              · {eff.timeframe.toUpperCase()}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
            {(
              [
                { id: 'ALL', label: `Semua (${PATTERN_CATALOG.length})` },
                { id: 'BUY', label: `BUY (${counts.buy})` },
                { id: 'SELL', label: `SELL (${counts.sell})` },
                { id: 'NETRAL', label: `NETRAL (${counts.netral})` },
                { id: 'VOLUME', label: `Volume (${counts.vol})` },
              ] as { id: GuideBiasFilter; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setBiasFilter(item.id)}
                className={`px-2.5 py-1 font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  biasFilter === item.id ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {onUpdatePatterns && (
            <div className="flex flex-wrap items-center gap-2">
              {filteredPatterns.length > 0 && filteredPatterns.length < PATTERN_CATALOG.length && (
                <button
                  type="button"
                  disabled={bulkSaving}
                  onClick={handleActivateOnlyFiltered}
                  className="px-2.5 py-1 text-xs font-medium text-sky-300 bg-sky-500/10 border border-sky-500/30 hover:bg-sky-500/20 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  Hanya Aktifkan {filteredPatterns.length} Terfilter
                </button>
              )}
              <button
                type="button"
                disabled={bulkSaving || eff.enabledPatterns.length === PATTERN_CATALOG.length}
                onClick={() => handleBulkActivate(PATTERN_CATALOG.map((p) => p.id))}
                className="px-2.5 py-1 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                Aktifkan Semua {PATTERN_CATALOG.length}
              </button>
            </div>
          )}
        </div>

        {onUpdatePatterns && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
            <span className="text-[11px] text-slate-400">Preset Strategi:</span>
            {PATTERN_STRATEGY_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={bulkSaving}
                title={preset.description}
                onClick={async () => {
                  setBulkSaving(true);
                  try {
                    await onUpdatePatterns([...preset.patternIds]);
                  } finally {
                    setBulkSaving(false);
                  }
                }}
                className="px-2.5 py-1 text-[11px] font-medium bg-[#0B0F17] border border-slate-800 hover:border-amber-500/50 text-slate-300 hover:text-amber-300 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Pattern Grid */}
      {filteredPatterns.length === 0 ? (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm font-medium text-slate-200">Tidak ada pola yang cocok dengan pencarian atau filter Anda.</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setCategoryFilter('ALL');
              setBiasFilter('ALL');
            }}
            className="px-3.5 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg cursor-pointer"
          >
            Reset Filter &amp; Tampilkan {PATTERN_CATALOG.length} Pola
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPatterns.map((pat) => {
            const isEnabled = eff.enabledPatterns.includes(pat.id);
            const isLastOne = isEnabled && eff.enabledPatterns.length <= 1;
            const biasColor =
              pat.bias === 'BUY' ? 'text-emerald-400' : pat.bias === 'SELL' ? 'text-rose-400' : 'text-sky-400';

            return (
              <article
                key={pat.id}
                className={`bg-[#111827] border rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isEnabled ? 'border-slate-800 hover:border-slate-700' : 'border-slate-800/60 opacity-75'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-100">{pat.name}</h3>
                        <span className={`text-xs font-mono-tabular font-semibold ${biasColor}`}>
                          {pat.bias === 'NETRAL' ? 'NETRAL · BREAKOUT' : pat.bias}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                        {pat.videoRef} · {PATTERN_CATEGORY_LABELS[pat.category]}
                        {pat.workbookTimeframe ? ` · TF ${pat.workbookTimeframe}` : ''}
                        {pat.difficulty ? ` · ${pat.difficulty}` : ''}
                        {` · ${pat.usesVolume ? 'Volume Aktif' : 'Price Action'}`}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isLastOne || togglingId === pat.id}
                      onClick={() => handleToggle(pat.id)}
                      title={
                        isLastOne
                          ? 'Minimal 1 pola harus tetap aktif'
                          : isEnabled
                          ? 'Nonaktifkan pola dari scanner'
                          : 'Aktifkan pola di scanner'
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
                        isEnabled
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                          : 'bg-[#0B0F17] border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {isEnabled ? <Check className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
                      {isEnabled ? 'Aktif' : 'Nonaktif'}
                    </button>
                  </div>

                  {renderPatternSchematic(pat)}

                  <dl className="space-y-1.5 text-xs border-t border-slate-800/80 pt-3">
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-400 shrink-0">Pemicu Entry</dt>
                      <dd className="text-slate-200 text-right">{pat.entryRule}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-400 shrink-0">Proyeksi Target</dt>
                      <dd className="text-emerald-300 text-right">{pat.targetRule}</dd>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-slate-400 shrink-0">Stop Loss</dt>
                      <dd className="text-orange-300 text-right">{pat.stopRule}</dd>
                    </div>
                  </dl>
                </div>

                <div className="text-[11px] text-slate-400 bg-[#0B0F17] border border-slate-800/80 rounded-lg px-3 py-2 leading-relaxed space-y-1">
                  <div>{pat.clipNote}</div>
                  {pat.avoidRule && (
                    <div className="text-amber-300/85">
                      <span className="font-semibold">Hindari jika:</span> {pat.avoidRule}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
