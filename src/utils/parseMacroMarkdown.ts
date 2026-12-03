import {
  BaselineMetric,
  BigMoveItem,
  CatalystItem,
  ClusterAnalysis,
  CommodityRationale,
  CommodityRow,
  CreditSpreadGate,
  CreditSpreadGateCheck,
  KillSwitch,
  LongShortPair,
  MacroReport,
  MatrixPick,
  RealYieldSensitivityRow,
  StressPoint,
  SubClusterTag,
  TacticalCapsule,
  Tone,
} from '../types/macro';
import { CLUSTER_REFERENCE_MAP } from '../data/referenceBaseline';

export function sanitizeMacroOutput(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi, '$1')
    .replace(/\[\[?\d+(?:\s*,\s*\d+)*\]?\]/g, '')
    .replace(/https?:\/\/[^\s)>\]]+/gi, '')
    .replace(/\$\s*(\d)/g, 'USD $1')
    .replace(/\$/g, 'USD ')
    .replace(/>=/g, 'greater than or equal to ')
    .replace(/<=/g, 'less than or equal to ')
    .replace(/</g, 'less than ')
    .replace(/(?<!-)>/g, 'greater than ')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

export function isPreGeneratedReport(text: string): boolean {
  const normalized = text.replace(/\r\n/g, '\n');
  const sectionMatches = [
    /(?:^|\n)#{1,4}\s*1\.\s*(?:Verified Macro|Live Macro|Macro)/i,
    /(?:^|\n)#{1,4}\s*2\.\s*Commodity/i,
    /(?:^|\n)#{1,4}\s*3\.\s*(?:8-Cluster|Cluster)/i,
    /(?:^|\n)#{1,4}\s*4\.\s*(?:Cross-Cluster|Smart Pairs|Portfolio)/i,
    /(?:^|\n)#{1,4}\s*5\.\s*(?:The\s+)?5-5-5/i,
    /(?:^|\n)#{1,4}\s*6\.\s*(?:The\s+)?15\s+Sub-Industry/i,
    /(?:^|\n)#{1,4}\s*7\.\s*(?:Systemic|4\s+Systemic)/i,
  ].filter((re) => re.test(normalized)).length;
  return sectionMatches >= 3;
}

function stripInlineMarkdown(s: string): string {
  return s
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*{2,}/g, '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripStatusEmojis(s: string): string {
  return s.replace(/[🟢🔴🔄📈⏸️📉⚠️]/g, '').replace(/\s+/g, ' ').trim();
}

function inferToneFromText(text: string, fallback: Tone = 'neutral'): Tone {
  if (text.includes('🟢')) return 'bullish';
  if (text.includes('🔴')) return 'bearish';
  if (text.includes('🔄')) return 'reversing';
  if (text.includes('⚠️')) return 'warning';
  if (text.includes('⏸️')) return 'neutral';

  const lower = text.toLowerCase();
  if (/\b(strong buy|bullish|calm contango|outperforming|rebound|seasonal|boosts|firm floor|steady)\b/.test(lower)) {
    return 'bullish';
  }
  if (/\b(bearish|panic|backwardation|capped|squeeze|pressures|hurt|crush|slump|sell)\b/.test(lower)) {
    return 'bearish';
  }
  if (/\b(reversing|troughing|peaking|bouncing|stabiliz|inflecting)\b/.test(lower)) {
    return 'reversing';
  }
  if (/\b(warning|elevated|jumpy|watch zone|intervention|near 20-year|tight|risk|bear-flattening)\b/.test(lower)) {
    return 'warning';
  }
  return fallback;
}

interface ParsedMarkdownTable {
  headers: string[];
  rows: string[][];
}

function parseMarkdownTables(block: string): ParsedMarkdownTable[] {
  const lines = block.split('\n');
  const tables: ParsedMarkdownTable[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    const next = i + 1 < lines.length ? lines[i + 1].trim() : '';

    if (
      line.includes('|') &&
      next.includes('|') &&
      /^\|?\s*[:\-]+(?:\s*\|\s*[:\-]+)*\s*\|?$/.test(next)
    ) {
      const splitRow = (rowLine: string): string[] => {
        let trimmed = rowLine.trim();
        if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
        if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
        return trimmed.split('|').map((c) => c.trim());
      };

      const headers = splitRow(line).map((h) => stripInlineMarkdown(h).toLowerCase());
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rLine = lines[i].trim();
        if (!rLine || !rLine.includes('|') || /^#{1,4}\s/.test(rLine)) break;
        const cells = splitRow(rLine);
        if (cells.length >= 2) {
          rows.push(cells);
        }
        i += 1;
      }
      tables.push({ headers, rows });
      continue;
    }
    i += 1;
  }

  return tables;
}

function splitSections(markdown: string): {
  preamble: string;
  sections: Record<number, string>;
} {
  const lines = markdown.split('\n');
  const markers: { num: number; lineIdx: number }[] = [];

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^#{1,4}\s*([1-7])\.\s+/);
    if (m) {
      const num = Number(m[1]);
      if (!markers.some((x) => x.num === num)) {
        markers.push({ num, lineIdx: i });
      }
    }
  }

  markers.sort((a, b) => a.lineIdx - b.lineIdx);
  const firstIdx = markers[0]?.lineIdx ?? lines.length;
  const preamble = lines.slice(0, firstIdx).join('\n');
  const sections: Record<number, string> = {};

  for (let i = 0; i < markers.length; i++) {
    const start = markers[i].lineIdx;
    const end = i + 1 < markers.length ? markers[i + 1].lineIdx : lines.length;
    sections[markers[i].num] = lines.slice(start, end).join('\n');
  }

  return { preamble, sections };
}

function extractSubBlock(sectionText: string, headingRegex: RegExp): string {
  const lines = sectionText.split('\n');
  let startIdx = -1;
  let headingLevel = 6;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const hMatch = trimmed.match(/^(#{2,5})\s+(.*)$/);
    if (hMatch && headingRegex.test(stripInlineMarkdown(hMatch[2]))) {
      startIdx = i + 1;
      headingLevel = hMatch[1].length;
      break;
    }
  }
  if (startIdx === -1) return '';

  let endIdx = lines.length;
  for (let i = startIdx; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === '---') {
      endIdx = i;
      break;
    }
    const hMatch = trimmed.match(/^(#{2,5})\s+/);
    if (hMatch && hMatch[1].length <= headingLevel) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join('\n').trim();
}

function collectListItems(block: string): string[] {
  const lines = block.split('\n');
  const items: string[] = [];
  let current = '';

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (/^\s*(?:[-*]|\d+\.)\s+/.test(line)) {
      if (current) items.push(current.trim());
      current = line.replace(/^\s*(?:[-*]|\d+\.)\s+/, '');
    } else if (current && line.trim() && !line.trim().startsWith('#') && line.trim() !== '---') {
      current += ' ' + line.trim();
    } else if (!line.trim() && current) {
      items.push(current.trim());
      current = '';
    }
  }
  if (current) items.push(current.trim());
  return items;
}

function extractTrailingSource(text: string): { cleanText: string; sourceDate: string } {
  const match = text.match(/\((Sources?:\s*[^)]+)\)\s*\.?\s*$/i);
  if (match) {
    const cleanText = text.slice(0, match.index).replace(/\.\s*$/, '').trim() + '.';
    return { cleanText, sourceDate: stripInlineMarkdown(match[1]) };
  }
  return { cleanText: text, sourceDate: '' };
}

function parseWeekAndBigMoves(preamble: string): {
  weekInBrief?: string;
  bigMoves?: BigMoveItem[];
} {
  const briefBlock = extractSubBlock(preamble, /the week in brief/i);
  const weekInBrief = briefBlock
    ? stripInlineMarkdown(
        briefBlock
          .split('\n')
          .filter((l) => l.trim() && l.trim() !== '---')
          .join(' ')
      )
    : undefined;

  const bigMovesBlock = extractSubBlock(preamble, /big moves/i);
  const rawMoves = collectListItems(bigMovesBlock);
  const bigMoves: BigMoveItem[] = rawMoves.map((raw) => {
    const { cleanText, sourceDate } = extractTrailingSource(stripInlineMarkdown(raw));
    // Extract leading asset before the main verb
    const assetMatch = raw.match(/^\*\*([^*]+)\*\*(?:\s*(?:&|and)\s*\*\*([^*]+)\*\*)?/i);
    let asset = '';
    if (assetMatch) {
      asset = assetMatch[2]
        ? `${stripInlineMarkdown(assetMatch[1])} & ${stripInlineMarkdown(assetMatch[2])}`
        : stripInlineMarkdown(assetMatch[1]);
    } else {
      const verbIdx = cleanText.search(
        /\s+(?:fell|dropped|plunged|slid|tumbled|jumped|surged|spiked|rose|rallied|climbed|gained|whipsawed|rebounded)\b/i
      );
      asset = verbIdx > 0 ? cleanText.slice(0, verbIdx).trim() : cleanText.split(' ').slice(0, 3).join(' ');
    }

    const openingNoParens = cleanText.replace(/\([^)]*\)/g, ' ').split(/[,;—–]|\.\s/)[0].toLowerCase();
    const hasWhipsaw = /->|→|whipsaw/i.test(cleanText);
    const leadDown = /\b(fell|dropped|plunged|slid|tumbled|declined|sank|collapsed|slumped)\b/i.test(openingNoParens);
    const leadUp = /\b(jumped|surged|spiked|rose|rallied|climbed|gained|rebounded|bounced)\b/i.test(openingNoParens);
    const isDown = leadDown || (!leadUp && /\b(fell|dropped|plunged|slid|tumbled|declined|sank|collapsed)\b/i.test(cleanText));
    const isUp = leadUp || (!leadDown && /\b(jumped|surged|spiked|rose|rallied|climbed|gained|rebounded|bounced)\b/i.test(cleanText));
    const direction: BigMoveItem['direction'] = hasWhipsaw
      ? 'volatile'
      : leadDown
        ? 'down'
        : leadUp
          ? 'up'
          : isDown && !isUp
            ? 'down'
            : isUp
              ? 'up'
              : 'volatile';

    // Concise move label
    const pctMatch =
      cleanText.match(
        /(?:fell|dropped|plunged|slid|tumbled|jumped|surged|spiked|rose|rallied|gained|up|down)\s+([+-]?\d+(?:\.\d+)?\s*(?:percent|%|basis points|bps))/i
      ) ?? cleanText.match(/([+-]?\d+(?:\.\d+)?\s*(?:percent|%|basis points|bps))/i);
    const toTargetMatch = cleanText.match(/\bto\s+((?:USD\s+)?\d[\d.,]*(?:\s*percent|%|\/[a-zA-Z]+)?)/i);
    let moveLabel = '';
    if (pctMatch) {
      const rawPct = pctMatch[1]
        .replace(/\s*percent/i, '%')
        .replace(/\s*basis\s+points/i, ' bps')
        .trim();
      const signed =
        direction === 'down' && !rawPct.startsWith('-') && !rawPct.startsWith('+')
          ? `-${rawPct}`
          : direction === 'up' && !rawPct.startsWith('+') && !rawPct.startsWith('-')
            ? `+${rawPct}`
            : rawPct;
      const targetStr = toTargetMatch ? toTargetMatch[1].replace(/\s*percent/i, '%').trim() : '';
      moveLabel = targetStr ? `${signed} (to ${targetStr})` : signed;
    } else {
      moveLabel = cleanText.slice(0, 36);
    }

    const dateMatch = cleanText.match(
      /\b((?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*|Black Friday),?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:–\d{1,2})?)\b/i
    );
    const dateLabel = dateMatch ? dateMatch[1] : '';

    const volMatch = cleanText.match(
      /(\b(?:its\s+)?(?:second-|third-)?(?:steepest|fastest|biggest|largest)(?:[^,();.]|\.\d)+|\b~?\d+(?:\.\d+)?\s*(?:x|times)\s+(?:its\s+)?(?:[^,();.]|\.\d)+|ATR\s+of\s+(?:[^,();.]|\.\d)+)/i
    );
    const volatilityTag = volMatch ? volMatch[1].replace(/\s*—.*$/, '').trim() : '';

    return {
      asset,
      direction,
      moveLabel,
      dateLabel,
      volatilityTag,
      detail: cleanText,
      sourceDate: sourceDate || 'Verified market report',
    };
  });

  return {
    ...(weekInBrief ? { weekInBrief } : {}),
    ...(bigMoves.length > 0 ? { bigMoves } : {}),
  };
}

function categorizeMetric(ticker: string, asset: string): BaselineMetric['category'] {
  const u = `${ticker} ${asset}`.toUpperCase();
  if (
    /\b(USOIL|UKOIL|WTI|BRENT|XAU|GOLD|HG1|COPPER|NG1|NATURAL GAS|XAG|SILVER)\b/.test(u) ||
    u.includes('COPPER / GOLD')
  ) {
    return 'commodities';
  }
  if (/\b(DXY|USDJPY|EURUSD|DOLLAR|YEN)\b/.test(u)) {
    return 'fx';
  }
  if (/\b(VIX|VIX3M|VVIX|MOVE|SPX|S&P|RSP|SPY|IWM|QQQ|BREADTH)\b/.test(u)) {
    return 'volatility';
  }
  return 'rates';
}

function parseBaselineTable(section1Text: string): BaselineMetric[] {
  const tables = parseMarkdownTables(section1Text);
  if (tables.length === 0) return [];
  const tbl = tables[0];

  const colIdx = (patterns: RegExp[], fallback: number): number => {
    const found = tbl.headers.findIndex((h) => patterns.some((p) => p.test(h)));
    return found >= 0 ? found : fallback;
  };

  const hasSeparateTicker = tbl.headers.some((h) => /^ticker$/i.test(h.trim()));
  const indicatorCol = colIdx([/indicator|asset|metric/i], 0);
  const tickerCol = hasSeparateTicker ? colIdx([/^ticker$/i], 1) : -1;
  const lastCol = colIdx([/last|latest|close|level/i], hasSeparateTicker ? 2 : 1);
  const w1Col = colIdx([/1w/i], hasSeparateTicker ? 3 : 2);
  const m1Col = colIdx([/1m/i], hasSeparateTicker ? 4 : 3);
  const sigCol = colIdx([/plain-english\s+signal|^signal/i], tbl.headers.length - 1);

  return tbl.rows.map((cells) => {
    const rawInd = stripInlineMarkdown(cells[indicatorCol] ?? '');
    let ticker = tickerCol >= 0 ? stripInlineMarkdown(cells[tickerCol] ?? '') : '';
    let asset = rawInd;

    if (!ticker) {
      const m = rawInd.match(/^(.+?)\s*\(([^)]+)\)$/);
      if (m) {
        const left = m[1].trim();
        const inside = m[2].trim();
        if (/\b(USOIL|UKOIL|XAUUSD|XAGUSD|HG1!|NG1!)\b/.test(inside)) {
          asset = left;
          ticker = inside;
        } else if (/^10Y-2Y\s+Spread/i.test(left)) {
          ticker = '10Y-2Y';
          asset = `${left} (${inside})`;
        } else if (/^VIX\s*\/\s*VIX3M/i.test(left)) {
          ticker = 'VIX/VIX3M';
          asset = `${left} (${inside})`;
        } else if (/^RSP\s+vs\s+SPY/i.test(left)) {
          ticker = 'RSP/SPY';
          asset = `${left} (${inside})`;
        } else if (/^HYG\s+vs\s+LQD/i.test(left)) {
          ticker = 'HYG/LQD';
          asset = `${left} (${inside})`;
        } else if (/^Copper\s*\/\s*Gold/i.test(left)) {
          ticker = 'HG/GC';
          asset = `${left} (${inside})`;
        } else {
          ticker = left;
          asset = inside;
        }
      } else {
        ticker = rawInd.split(/\s+/)[0] || rawInd;
      }
    }

    const rawSignal = cells[sigCol] ?? '';
    const latestClose = stripInlineMarkdown(cells[lastCol] ?? 'N/A');
    const change1W = stripInlineMarkdown(cells[w1Col] ?? 'N/A');
    const change1M = stripInlineMarkdown(cells[m1Col] ?? 'N/A');
    const signal = stripStatusEmojis(stripInlineMarkdown(rawSignal));
    const tone = inferToneFromText(`${rawSignal} ${change1W}`, 'neutral');

    return {
      asset,
      ticker,
      category: categorizeMetric(ticker, asset),
      latestClose,
      change1W,
      change1M,
      signal,
      tone,
    };
  });
}

function parseCreditSpreadGate(section1Text: string): CreditSpreadGate | undefined {
  const gateBlock = extractSubBlock(section1Text, /spx\s+credit-spread\s+gate/i);
  if (!gateBlock) return undefined;

  const items = collectListItems(gateBlock);
  const checks: CreditSpreadGateCheck[] = [];
  let verdict: CreditSpreadGate['verdict'] = 'caution';
  let verdictLabel = 'CAUTION';
  let summary = '';

  for (const item of items) {
    const clean = stripInlineMarkdown(item);
    if (/^gate\s*verdict\s*:/i.test(clean)) {
      const rest = clean.replace(/^gate\s*verdict\s*:\s*/i, '').trim();
      const lower = rest.toLowerCase();
      if (rest.includes('🔴') || /\bwait\b|\bstand aside\b|\bfail\b/i.test(lower)) {
        verdict = 'wait';
      } else if (rest.includes('⏸️') || /\bcaution\b|\bhalf size\b/i.test(lower)) {
        verdict = 'caution';
      } else if (rest.includes('🟢') || /\bgo\b|\bclear\b|\bgreen\b/i.test(lower)) {
        verdict = 'go';
      }

      const splitIdx = rest.search(/\s+[—–-]{1,2}\s+/);
      if (splitIdx > 0) {
        verdictLabel = stripStatusEmojis(rest.slice(0, splitIdx)).trim();
        summary = rest.slice(splitIdx).replace(/^\s*[—–-]+\s*/, '').trim();
      } else {
        verdictLabel = stripStatusEmojis(rest);
        summary = rest;
      }
      continue;
    }

    const dashIdx = clean.search(/\s+[—–-]{1,2}\s+/);
    const left = dashIdx > 0 ? clean.slice(0, dashIdx) : clean;
    const detail = dashIdx > 0 ? clean.slice(dashIdx).replace(/^\s*[—–-]+\s*/, '').trim() : clean;

    const colonParts = left.split(':');
    const name = colonParts[0].trim();
    const statusText = (colonParts.slice(1).join(':') || left).toLowerCase();
    let status: CreditSpreadGateCheck['status'] = 'caution';
    if (/\bfail\b|\bbackwardation\b|\bstand aside\b/i.test(statusText) && !/\bpass\b/.test(statusText)) {
      status = 'fail';
    } else if (/\bcaution\b/i.test(statusText)) {
      status = 'caution';
    } else if (/\bpass\b/i.test(statusText)) {
      status = 'pass';
    }

    checks.push({ name, status, detail });
  }

  const combinedText = checks.map((c) => `${c.name} ${c.detail}`).join(' ').toLowerCase();
  if (checks.length === 0 || !/\b(vix|vix3m|vvix|spx|200\s*dma|20\s*dma|term\s*structure)\b/.test(combinedText)) {
    return undefined;
  }

  return {
    verdict,
    verdictLabel,
    summary: summary || verdictLabel,
    checks,
  };
}

function parseSection1(section1Text: string, preamble: string): MacroReport['section1'] {
  const { weekInBrief, bigMoves } = parseWeekAndBigMoves(preamble);

  const snapMatch = section1Text.match(/\*{0,2}Data Snapshot(?:\s+as of)?\s*[:]*\s*([^\n]+)/i);
  const verificationTimestamp = snapMatch
    ? stripInlineMarkdown(snapMatch[1])
    : 'Verified Market Snapshot';

  const baselineMetrics = parseBaselineTable(section1Text);
  const creditSpreadGate = parseCreditSpreadGate(section1Text);

  const catalystsBlock = extractSubBlock(section1Text, /7-day\s+news|catalysts?\s*&\s*upcoming/i);
  const catalystLines = collectListItems(catalystsBlock);
  const catalysts: CatalystItem[] = [];
  let upcomingCalendar = 'See Section 1 markdown for upcoming scheduled events.';

  for (const raw of catalystLines) {
    const clean = stripInlineMarkdown(raw);
    const colonIdx = clean.indexOf(':');
    const title = colonIdx > 0 ? clean.slice(0, colonIdx).trim() : 'Market Catalyst';
    const body = colonIdx > 0 ? clean.slice(colonIdx + 1).trim() : clean;

    if (/^upcoming\s*(?:catalysts|events|calendar)/i.test(title)) {
      upcomingCalendar = body;
      continue;
    }

    const { cleanText, sourceDate } = extractTrailingSource(body);
    catalysts.push({
      title,
      detail: cleanText,
      sourceDate: sourceDate || 'Past 7 days',
    });
  }

  const regimeBlock = extractSubBlock(section1Text, /market\s+regime/i);
  const regimeMatch = regimeBlock.match(/Regime\s*:\s*\*{0,2}\s*([^\n]+)/i);
  const regimeName = regimeMatch
    ? stripInlineMarkdown(regimeMatch[1]).replace(/\.$/, '').trim()
    : 'Macro Regime Scan';

  const chainMatch = regimeBlock.match(/Cause-and-Effect\s+Chain\s*:\s*([^\n]+)/i);
  const causalChain = chainMatch
    ? stripInlineMarkdown(chainMatch[1])
        .split(/\s*(?:->|→)\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const stressBlock = extractSubBlock(section1Text, /fracture\s+points|stress\s+points/i);
  const stressItems = collectListItems(stressBlock);
  const stressPoints: StressPoint[] = stressItems.map((raw) => {
    const clean = stripInlineMarkdown(raw);
    const colonIdx = clean.indexOf(':');
    return {
      title: colonIdx > 0 ? clean.slice(0, colonIdx).trim() : 'Macro Risk',
      detail: colonIdx > 0 ? clean.slice(colonIdx + 1).trim() : clean,
    };
  });

  return {
    ...(weekInBrief ? { weekInBrief } : {}),
    ...(bigMoves ? { bigMoves } : {}),
    verificationTimestamp,
    baselineMetrics,
    ...(creditSpreadGate ? { creditSpreadGate } : {}),
    catalysts,
    upcomingCalendar,
    regimeName,
    causalChain,
    stressPoints,
  };
}

function extractRsi(text: string): number | null {
  const rangeMatch = text.match(/RSI\s*~?\s*(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)/i);
  if (rangeMatch) {
    const avg = (Number(rangeMatch[1]) + Number(rangeMatch[2])) / 2;
    return Math.round(avg * 10) / 10;
  }
  const singleMatch = text.match(/RSI\s*(?:oversold|neutral|healthy|overbought|at|:|~|\()*\s*~?\s*(\d+(?:\.\d+)?)/i);
  if (singleMatch) {
    const n = Number(singleMatch[1]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseSection2(section2Text: string, baselineMetrics: BaselineMetric[]): MacroReport['section2'] {
  const tables = parseMarkdownTables(section2Text);
  const commodities: CommodityRow[] = [];

  if (tables.length > 0) {
    const tbl = tables[0];
    const colIdx = (patterns: RegExp[], fallback: number): number => {
      const found = tbl.headers.findIndex((h) => patterns.some((p) => p.test(h)));
      return found >= 0 ? found : fallback;
    };

    const hasSeparate1W1M = tbl.headers.some((h) => /^1w\s*\/\s*1m/i.test(h.trim()));
    const nameCol = colIdx([/commodity/i], 0);
    const priceCol = colIdx([/last\s*price/i], 1);
    const chgCol = hasSeparate1W1M ? colIdx([/^1w\s*\/\s*1m/i], 2) : -1;
    const postureCol = colIdx([/posture|chart/i], hasSeparate1W1M ? 3 : 2);
    const viewCol = colIdx([/view|conviction/i], hasSeparate1W1M ? 4 : 3);
    const driverCol = colIdx([/driver/i], hasSeparate1W1M ? 5 : 4);

    for (const cells of tbl.rows) {
      const rawName = stripInlineMarkdown(cells[nameCol] ?? '');
      const nameMatch = rawName.match(/^(.+?)\s*\(([^)]+)\)$/);
      const name = nameMatch ? nameMatch[1].trim() : rawName;
      const ticker = nameMatch ? nameMatch[2].trim() : rawName.split(/\s+/)[0];

      const rawPriceCell = stripInlineMarkdown(cells[priceCol] ?? '');
      let lastPrice = rawPriceCell;
      let change1W = 'N/A';
      let change1M = 'N/A';

      if (chgCol >= 0) {
        const chgText = stripInlineMarkdown(cells[chgCol] ?? '');
        const parts = chgText.split('/').map((p) => p.trim());
        change1W = parts[0] || 'N/A';
        change1M = parts[1] || 'N/A';
      } else {
        const mergedMatch = rawPriceCell.match(/^(.+?)\s*\(([^/)]+)\s*\/\s*([^)]+)\)$/);
        if (mergedMatch) {
          lastPrice = mergedMatch[1].trim();
          change1W = mergedMatch[2].trim();
          change1M = mergedMatch[3].trim();
        }
      }

      const technicalPosture = stripInlineMarkdown(cells[postureCol] ?? '');
      const rsiValue = extractRsi(technicalPosture);

      const rawView = cells[viewCol] ?? '';
      const cleanView = stripStatusEmojis(stripInlineMarkdown(rawView));
      const convMatch = cleanView.match(/\(([^)]+)\)\s*$/);
      const conviction = convMatch ? convMatch[1].trim() : 'Med';
      const viewLabel = convMatch ? cleanView.slice(0, convMatch.index).trim() : cleanView;
      const viewBiasRaw = inferToneFromText(rawView, 'neutral');
      const viewBias: CommodityRow['viewBias'] =
        viewBiasRaw === 'warning' ? 'reversing' : viewBiasRaw;

      const driver = stripInlineMarkdown(cells[driverCol] ?? '');

      commodities.push({
        name,
        ticker,
        lastPrice,
        change1W,
        change1M,
        technicalPosture,
        rsiValue,
        viewBias,
        viewLabel,
        conviction,
        driver,
      });
    }
  }

  const afterTableIdx = section2Text.search(/\n-\s+\*\*/);
  const bulletRegion = afterTableIdx >= 0 ? section2Text.slice(afterTableIdx) : '';
  const rationaleBullets = collectListItems(bulletRegion);

  const rationales: CommodityRationale[] = rationaleBullets.map((raw) => {
    const clean = stripInlineMarkdown(raw);
    const colonIdx = clean.indexOf(':');
    const rawTitle = colonIdx > 0 ? clean.slice(0, colonIdx).trim() : 'Commodity Complex';
    const fullBody = colonIdx > 0 ? clean.slice(colonIdx + 1).trim() : clean;

    const sentences = fullBody.split(/(?<=\.)\s+(?=[A-Z])/);
    let equityTransmission = '';
    let body = fullBody;
    const impactIdx = sentences.findIndex((s) =>
      /\b(Cluster\s+\d|XLE|GDX|Winner|favors?|hurts?|aids?|tailwind|margin\s+tax|pressure)\b/i.test(s)
    );
    if (impactIdx >= 0 && sentences.length > 1) {
      equityTransmission = sentences.slice(impactIdx).join(' ').trim();
      body = sentences.slice(0, impactIdx).join(' ').trim() || fullBody;
    } else if (sentences.length > 1) {
      equityTransmission = sentences[sentences.length - 1].trim();
      body = sentences.slice(0, -1).join(' ').trim();
    }

    const lowerTitle = rawTitle.toLowerCase();
    let bias: CommodityRationale['bias'] = inferToneFromText(raw, 'neutral') === 'warning' ? 'reversing' : (inferToneFromText(raw, 'neutral') as CommodityRationale['bias']);
    const matchingComm = commodities.find(
      (c) =>
        (lowerTitle.includes('oil') && (c.ticker === 'USOIL' || c.ticker === 'UKOIL')) ||
        (lowerTitle.includes('gold') && c.ticker === 'XAUUSD') ||
        (lowerTitle.includes('copper') && c.ticker === 'HG1!')
    );
    if (matchingComm) {
      bias = matchingComm.viewBias;
    }

    return {
      title: rawTitle,
      bias,
      body,
      equityTransmission: equityTransmission || body,
    };
  });

  const copperGoldRow = baselineMetrics.find((m) =>
    /copper\s*\/\s*gold/i.test(`${m.asset} ${m.ticker}`)
  );
  const copperGoldBullet = rationaleBullets
    .map(stripInlineMarkdown)
    .find((b) => /copper\/gold\s+ratio/i.test(b));
  let copperGoldSignal = 'Copper/Gold ratio signals selective industrial demand.';
  if (copperGoldBullet) {
    const bodyOnly = copperGoldBullet.replace(/^Copper\s*(?:&|and)\s*Natural\s*Gas\s*:\s*/i, '').trim();
    const cgSent = bodyOnly
      .split(/(?<=\.)\s+/)
      .find((s) => /copper\/gold/i.test(s));
    if (cgSent) copperGoldSignal = cgSent.trim();
  } else if (copperGoldRow) {
    copperGoldSignal = `Copper/Gold Ratio at ${copperGoldRow.latestClose} (1W: ${copperGoldRow.change1W}, 1M: ${copperGoldRow.change1M}) — ${copperGoldRow.signal}.`;
  }

  return {
    commodities,
    rationales,
    copperGoldSignal,
  };
}

function splitOutsideParens(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;

    if ((ch === ',' || ch === ';') && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function extractTickersList(text: string): string[] {
  const cleaned = stripInlineMarkdown(text)
    .replace(/\b(?:and|or|avoid|short|favor|pure|gold|miners|rate-squeezed|regionals|like|high-cost)\b/gi, ' ')
    .replace(/[()]/g, ' ');
  const tokens = cleaned.match(/\b[A-Z]{1,5}(?:\.[A-Z]{1,2})?\b/g) ?? [];
  const excluded = new Set(['USD', 'ETF', 'DMA', 'RSI', 'YTD', 'AI', 'NIM', 'CRE', 'EV', 'US']);
  const out: string[] = [];
  for (const t of tokens) {
    if (!excluded.has(t) && !out.includes(t)) {
      out.push(t);
    }
  }
  return out;
}

function scoreToBias(score: number, rawBiasLabel: string): ClusterAnalysis['bias'] {
  if (score >= 5) return 'strong-bullish';
  if (score >= 2) return 'bullish';
  if (score <= -5) return 'strong-bearish';
  if (score <= -2) return 'bearish';
  const lower = rawBiasLabel.toLowerCase();
  if (lower.includes('strong bullish')) return 'strong-bullish';
  if (lower.includes('bullish')) return 'bullish';
  if (lower.includes('strong bearish')) return 'strong-bearish';
  if (lower.includes('bearish')) return 'bearish';
  return 'neutral';
}

function parseSection3(section3Text: string): MacroReport['section3'] {
  const tables = parseMarkdownTables(section3Text);
  const summaryTable = tables[0];
  const quickTable = tables.length > 1 ? tables[tables.length - 1] : undefined;

  const byId = new Map<string, ClusterAnalysis>();

  // 1) Seed from Summary Table
  if (summaryTable) {
    summaryTable.rows.forEach((cells, idx) => {
      const col0 = stripInlineMarkdown(cells[0] ?? '');
      const rankMatch = col0.match(/^(\d+)\.\s*/);
      const rank = rankMatch ? Number(rankMatch[1]) : idx + 1;
      const codeMatch = col0.match(/\b(C[1-8])\b/i);
      const id = codeMatch ? codeMatch[1].toUpperCase() : `C${idx + 1}`;
      const cleanName = col0
        .replace(/^\d+\.\s*/, '')
        .replace(/\(\s*C[1-8]\s*\)/i, '')
        .trim();

      const primaryEtf = stripInlineMarkdown(cells[1] ?? '');
      const rawScoreCell = cells[2] ?? '';
      const cleanScoreCell = stripStatusEmojis(stripInlineMarkdown(rawScoreCell));
      const scoreMatch = cleanScoreCell.match(/([+-]?\d+)/);
      const score = scoreMatch ? Number(scoreMatch[1]) : 0;
      const biasParen = cleanScoreCell.match(/\(([^)]+)\)/);
      const biasLabel = biasParen
        ? biasParen[1].trim()
        : cleanScoreCell.replace(/^[+-]?\d+\s*/, '').trim() || 'Neutral';
      const bias = scoreToBias(score, biasLabel);

      const rawMomCell = cells[3] ?? '';
      const cleanMom = stripStatusEmojis(stripInlineMarkdown(rawMomCell));
      const slashIdx = cleanMom.indexOf('/');
      const momentumLabel = slashIdx > 0 ? cleanMom.slice(0, slashIdx).trim() : cleanMom;
      const lifecycleStage = slashIdx > 0 ? cleanMom.slice(slashIdx + 1).trim() : 'Neutral';
      const momLower = `${rawMomCell} ${momentumLabel}`.toLowerCase();
      const momentumDirection: ClusterAnalysis['momentumDirection'] =
        rawMomCell.includes('📈') || momLower.includes('improv')
          ? 'improving'
          : rawMomCell.includes('📉') || momLower.includes('deterior')
            ? 'deteriorating'
            : 'stable';

      const tradingView = stripInlineMarkdown(cells[4] ?? '');
      const stanceSummary = tradingView.split(/[.(]/)[0].trim() || 'Neutral';

      byId.set(id, {
        id,
        rank,
        name: cleanName,
        primaryEtf,
        score,
        bias,
        biasLabel,
        momentumDirection,
        momentumLabel,
        lifecycleStage,
        tradingView,
        factorBreakdown: { a: 0, b: 0, c: 0, d: 0 },
        technicalContext: '',
        rsiValue: null,
        rating1D: 'Neutral',
        verifiedCatalyst: '',
        subClusters: [],
        clusterRationale: tradingView,
        favoredTickers: [],
        avoidTickers: [],
        stanceSummary,
        conviction: Math.abs(score) >= 5 ? 'High' : Math.abs(score) >= 2 ? 'Med' : 'Low',
      });
    });
  }

  // 2) Parse Cluster-by-Cluster Breakdown blocks
  const breakdownBlock = extractSubBlock(section3Text, /cluster-by-cluster\s+breakdown/i) || section3Text;
  const blockLines = breakdownBlock.split('\n');
  const clusterBlocks: { header: string; lines: string[] }[] = [];
  let activeBlock: { header: string; lines: string[] } | null = null;

  for (const line of blockLines) {
    const trimmed = line.trim();
    if (/^#{3,4}\s+Quick\s+Ticker/i.test(trimmed)) break;
    const isClusterHeader =
      /^(?:#{3,4}\s*)?\*{0,2}\d+\.\s+.+?\(\s*`?(?:XLV|XLE|XLF|XLI|XLP|XLY|SMH|IGV|SOXX|XLU|XLC|XLB)`?\s*\)\s*[—–-]/i.test(
        trimmed
      );
    if (isClusterHeader) {
      if (activeBlock) clusterBlocks.push(activeBlock);
      activeBlock = { header: trimmed, lines: [] };
    } else if (activeBlock) {
      activeBlock.lines.push(line);
    }
  }
  if (activeBlock) clusterBlocks.push(activeBlock);

  for (const blk of clusterBlocks) {
    const headerClean = stripStatusEmojis(stripInlineMarkdown(blk.header));
    const etfMatch = headerClean.match(/\(([^)]+)\)/);
    const etf = etfMatch ? etfMatch[1].trim().toUpperCase() : '';
    const rankMatch = headerClean.match(/^(\d+)\./);
    const rank = rankMatch ? Number(rankMatch[1]) : 0;

    let target = Array.from(byId.values()).find(
      (c) => (etf && c.primaryEtf.toUpperCase() === etf) || (rank > 0 && c.rank === rank)
    );
    if (!target) {
      const ref = CLUSTER_REFERENCE_MAP.find((r) => etf && r.proxies.toUpperCase().includes(etf));
      const fallbackId = ref?.code ?? `C${clusterBlocks.indexOf(blk) + 1}`;
      const scoreMatch = headerClean.match(/Score\s*:\s*([+-]?\d+)/i);
      const score = scoreMatch ? Number(scoreMatch[1]) : 0;
      target = {
        id: fallbackId,
        rank: rank || clusterBlocks.indexOf(blk) + 1,
        name: headerClean.replace(/^\d+\.\s*/, '').split('(')[0].trim(),
        primaryEtf: etf || ref?.proxies.split(',')[0].trim() || 'ETF',
        score,
        bias: scoreToBias(score, headerClean),
        biasLabel: 'Neutral',
        momentumDirection: 'stable',
        momentumLabel: 'Stable',
        lifecycleStage: 'Active',
        tradingView: 'Neutral',
        factorBreakdown: { a: 0, b: 0, c: 0, d: 0 },
        technicalContext: '',
        rsiValue: null,
        rating1D: 'Neutral',
        verifiedCatalyst: '',
        subClusters: [],
        clusterRationale: '',
        favoredTickers: [],
        avoidTickers: [],
        stanceSummary: 'Neutral',
        conviction: 'Med',
      };
      byId.set(target.id, target);
    }

    const bullets = collectListItems(blk.lines.join('\n'));
    for (const rawBullet of bullets) {
      const clean = stripInlineMarkdown(rawBullet);
      const colonIdx = clean.indexOf(':');
      if (colonIdx <= 0) continue;
      const key = clean.slice(0, colonIdx).trim().toLowerCase();
      const val = clean.slice(colonIdx + 1).trim();

      if (key.startsWith('score')) {
        const a = Number(val.match(/\bA\s*([+-]?\d+)/i)?.[1] ?? 0);
        const b = Number(val.match(/\bB\s*([+-]?\d+)/i)?.[1] ?? 0);
        const c = Number(val.match(/\bC\s*([+-]?\d+)/i)?.[1] ?? 0);
        const d = Number(val.match(/\bD\s*([+-]?\d+)/i)?.[1] ?? 0);
        target.factorBreakdown = { a, b, c, d };
      } else if (key.includes('chart')) {
        target.technicalContext = val;
        target.rsiValue = extractRsi(val);
        const ratingMatch = val.match(/Rating\s*:\s*([^.(]+)/i);
        if (ratingMatch) {
          target.rating1D = ratingMatch[1].trim();
        } else if (/strong buy/i.test(val)) {
          target.rating1D = 'Strong Buy';
        } else if (/\bbuy\b/i.test(val)) {
          target.rating1D = 'Buy';
        } else if (/\bsell\b/i.test(val)) {
          target.rating1D = 'Sell';
        }
      } else if (key.includes('catalyst')) {
        target.verifiedCatalyst = val;
      } else if (key.includes('sub-group') || key.includes('sub-cluster')) {
        const rawSegments = splitOutsideParens(rawBullet.slice(rawBullet.indexOf(':') + 1));
        const subClusters: SubClusterTag[] = rawSegments.map((seg) => {
          const statusRaw = inferToneFromText(seg, 'neutral');
          const status: SubClusterTag['status'] =
            statusRaw === 'warning' ? 'reversing' : statusRaw;
          const cleanSeg = stripStatusEmojis(stripInlineMarkdown(seg));
          const parenMatch = cleanSeg.match(/^(.+?)\s*\(([^)]+)\)\s*\.?$/);
          return {
            name: parenMatch ? parenMatch[1].trim() : cleanSeg.replace(/\.$/, '').trim(),
            status,
            note: parenMatch ? parenMatch[2].trim() : '',
          };
        });
        target.subClusters = subClusters;
      } else if (key.includes('trading focus') || key.includes('watchlist')) {
        const favorMatch = val.match(/\bFavor\s+([^;.]+)/i);
        const avoidMatch = val.match(/\b(?:Avoid|avoid)\s+([^;.]+)/i);
        if (favorMatch) {
          target.favoredTickers = extractTickersList(favorMatch[1]);
        }
        if (avoidMatch) {
          target.avoidTickers = extractTickersList(avoidMatch[1]);
        }
        const beforeTickers = val
          .replace(/\bFavor\s+[^.]+\.?/i, '')
          .replace(/\bAvoid\s+[^.]+\.?/i, '')
          .trim();
        if (beforeTickers) {
          target.clusterRationale = beforeTickers;
        }
      }
    }
  }

  // 3) Enrich from Quick Ticker-Picking Summary Table
  if (quickTable && quickTable !== summaryTable) {
    for (const cells of quickTable.rows) {
      const col0 = stripInlineMarkdown(cells[0] ?? '');
      const codeMatch = col0.match(/\b(C[1-8])\b/i);
      const id = codeMatch ? codeMatch[1].toUpperCase() : '';
      const target = id ? byId.get(id) : undefined;
      if (!target) continue;

      const stanceCell = stripInlineMarkdown(cells[1] ?? '');
      const convMatch = stanceCell.match(/\(([^)]+)\)/);
      if (convMatch) {
        target.conviction = convMatch[1].trim();
        target.stanceSummary = stanceCell.slice(0, convMatch.index).trim();
      } else if (stanceCell) {
        target.stanceSummary = stanceCell;
      }

      const reasonCell = stripInlineMarkdown(cells[2] ?? '');
      if (reasonCell) {
        target.clusterRationale = reasonCell;
      }

      const favCell = cells[3] ?? '';
      const favTickers = extractTickersList(favCell);
      if (favTickers.length > 0) target.favoredTickers = favTickers;

      const avCell = cells[4] ?? '';
      const avTickers = extractTickersList(avCell);
      if (avTickers.length > 0) target.avoidTickers = avTickers;
    }
  }

  const clusters = Array.from(byId.values()).sort((a, b) => a.rank - b.rank);
  return { clusters };
}

function parsePortfolioPosture(section4Text: string): MacroReport['section4']['portfolioPosture'] {
  const bullets = collectListItems(section4Text);
  const mixRaw = bullets.find((b) => /portfolio\s*mix/i.test(stripInlineMarkdown(b)));
  const cleanMix = mixRaw ? stripInlineMarkdown(mixRaw).replace(/^[^:]+:\s*/, '') : '';

  let netEquityTilt = cleanMix || 'Balanced net equity posture';
  let factorTilt = 'Quality Value & Cash-Flow Compounders over Long-Duration Growth';
  let commodityTilt = 'Selective Energy & Gas tilt';
  let hedgeCashPosture = 'Short-duration T-bills + selective tail hedges';

  if (cleanMix) {
    const eqMatch = cleanMix.match(/(\d+\s*[–-]\s*\d+\s*(?:percent|%)\s+net\s+equity[^,)]*)/i);
    const cashMatch = cleanMix.match(/(\d+\s*[–-]\s*\d+\s*(?:percent|%)\s+(?:short-duration[^,)]+|cash[^,)]*))/i);
    const commMatch = cleanMix.match(/(\d+\s*[–-]\s*\d+\s*(?:percent|%)\s+commodity[^,)]*)/i);
    const hedgeMatch = cleanMix.match(/(\d+\s*(?:[–-]\s*\d+\s*)?(?:percent|%)\s+tail\s+hedges?)/i);

    const headlineMatch = cleanMix.match(/Hold\s+a\s+([^(]+)/i);
    if (eqMatch) {
      netEquityTilt = headlineMatch
        ? `${headlineMatch[1].trim()} (${eqMatch[1].trim()})`
        : eqMatch[1].trim();
    } else if (headlineMatch) {
      netEquityTilt = headlineMatch[1].trim();
    }

    const tiltSent = cleanMix.match(/Tilt\s+heavily\s+toward\s+(.+)/i) || cleanMix.match(/Focus\s+on\s+(.+)/i);
    if (tiltSent) {
      factorTilt = tiltSent[1].replace(/\.$/, '').trim();
    }
    if (commMatch) {
      commodityTilt = commMatch[1].trim();
    }
    if (cashMatch || hedgeMatch) {
      hedgeCashPosture = [cashMatch?.[1]?.trim(), hedgeMatch?.[1]?.trim()].filter(Boolean).join(' · ');
    }
  }

  return {
    netEquityTilt,
    factorTilt,
    commodityTilt,
    hedgeCashPosture,
  };
}

function parseSection4(section4Text: string): MacroReport['section4'] {
  const portfolioPosture = parsePortfolioPosture(section4Text);

  const lines = section4Text.split('\n');
  const pairsLines: string[] = [];
  const hedgesLines: string[] = [];
  let mode: 'none' | 'pairs' | 'hedges' = 'none';

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{2,5}\s+Real\s+Yield/i.test(trimmed)) break;
    if (/^-\s+\*\*Top\s+3\s+Long\/Short\s+Pairs/i.test(trimmed)) {
      mode = 'pairs';
      continue;
    }
    if (/^-\s+\*\*Top\s+2\s+Portfolio\s+Hedges/i.test(trimmed)) {
      mode = 'hedges';
      continue;
    }
    if (mode === 'pairs' && /^\d+\./.test(trimmed)) {
      pairsLines.push(trimmed);
    } else if (mode === 'hedges' && /^\d+\./.test(trimmed)) {
      hedgesLines.push(trimmed);
    }
  }

  const topPairs: LongShortPair[] = pairsLines.map((raw) => {
    const clean = stripInlineMarkdown(raw).replace(/^\d+\.\s*/, '');
    const titleEnd = clean.search(/\s*(?:\(\s*Score|\s+[—–-]{1,2}\s+)/i);
    const title = titleEnd > 0 ? clean.slice(0, titleEnd).trim() : clean;

    const legsMatch = title.match(/Long\s+([A-Z0-9]+).*?Short\s+([A-Z0-9]+)/i);
    const longLeg = legsMatch ? legsMatch[1] : 'Long';
    const shortLeg = legsMatch ? legsMatch[2] : 'Short';

    const gapMatch = clean.match(/Score\s*Gap\s*:\s*([^;)]+)/i);
    const ratioMatch = clean.match(/Ratio\s*:\s*([^;)]+)/i);
    const scoreSpread = gapMatch ? gapMatch[1].trim() : 'N/A';
    const ratioProxy = ratioMatch ? ratioMatch[1].trim() : `${longLeg}/${shortLeg}`;

    const dashIdx = clean.search(/\s+[—–-]{1,2}\s+/);
    const body = dashIdx > 0 ? clean.slice(dashIdx).replace(/^\s*[—–-]+\s*/, '').trim() : clean;
    const invIdx = body.search(/\bInvalidation\s*:/i);
    const causalThesis = invIdx > 0 ? body.slice(0, invIdx).trim() : body;
    const invalidation =
      invIdx >= 0
        ? body
            .slice(invIdx)
            .replace(/^Invalidation\s*:\s*/i, '')
            .trim()
        : 'Monitor cluster score flip.';

    return {
      title,
      longLeg,
      shortLeg,
      scoreSpread,
      ratioProxy,
      causalThesis,
      invalidation,
    };
  });

  const macroHedges = hedgesLines.map((raw) => {
    const clean = stripInlineMarkdown(raw).replace(/^\d+\.\s*/, '');
    const colonIdx = clean.indexOf(':');
    return {
      title: colonIdx > 0 ? clean.slice(0, colonIdx).trim() : 'Portfolio Hedge',
      detail: colonIdx > 0 ? clean.slice(colonIdx + 1).trim() : clean,
    };
  });

  const tables = parseMarkdownTables(section4Text);
  const realYieldSensitivity: RealYieldSensitivityRow[] = [];
  if (tables.length > 0) {
    const tbl = tables[tables.length - 1];
    const hasProxyCol = tbl.headers.some((h) => /^proxy$/i.test(h.trim()));
    for (const cells of tbl.rows) {
      const rawCluster = stripInlineMarkdown(cells[0] ?? '');
      const parenProxy = rawCluster.match(/\(([^)]+)\)\s*$/);
      const proxy = hasProxyCol
        ? stripInlineMarkdown(cells[1] ?? '')
        : parenProxy
          ? parenProxy[1].trim()
          : 'ETF';
      const cluster = hasProxyCol
        ? rawCluster
        : parenProxy
          ? rawCluster.slice(0, parenProxy.index).trim()
          : rawCluster;

      const sensitivityLabel = stripInlineMarkdown(cells[hasProxyCol ? 2 : 1] ?? '');
      const channel = stripInlineMarkdown(cells[hasProxyCol ? 3 : 2] ?? '');

      const low = sensitivityLabel.toLowerCase();
      let sensitivityTier: RealYieldSensitivityRow['sensitivityTier'] = 'neutral';
      if (low.includes('mixed') || low.includes('bifurcated') || (low.includes('positive') && low.includes('negative'))) {
        sensitivityTier = 'bifurcated';
      } else if (low.includes('neutral')) {
        sensitivityTier = 'neutral';
      } else if (low.includes('high negative') || low.includes('high-negative')) {
        sensitivityTier = 'high-negative';
      } else if (low.includes('moderate') && low.includes('negative')) {
        sensitivityTier = 'moderate-negative';
      } else if (low.includes('positive')) {
        sensitivityTier = 'positive';
      } else if (low.includes('negative')) {
        sensitivityTier = 'moderate-negative';
      }

      realYieldSensitivity.push({
        cluster,
        proxy,
        sensitivityTier,
        sensitivityLabel,
        channel,
      });
    }
  }

  return {
    portfolioPosture,
    topPairs,
    macroHedges,
    realYieldSensitivity,
  };
}

function parseSection5(section5Text: string): MacroReport['section5'] {
  const tables = parseMarkdownTables(section5Text);
  const matrixPicks: MatrixPick[] = [];
  if (tables.length === 0) return { matrixPicks };

  const tbl = tables[0];
  let bullIdx = 0;
  let bearIdx = 0;
  let revIdx = 0;

  for (const cells of tbl.rows) {
    const catRaw = cells[0] ?? '';
    const catClean = stripStatusEmojis(stripInlineMarkdown(catRaw));
    const lowerCat = catClean.toLowerCase();

    let category: MatrixPick['category'] = 'bullish';
    if (catRaw.includes('🔴') || lowerCat.includes('bearish')) {
      category = 'bearish';
    } else if (catRaw.includes('🔄') || lowerCat.includes('revers')) {
      category = 'reversing';
    } else if (catRaw.includes('🟢') || lowerCat.includes('bullish')) {
      category = 'bullish';
    }

    const numMatch = catClean.match(/(\d+)/);
    let index = numMatch ? Number(numMatch[1]) : 0;
    if (category === 'bullish') {
      bullIdx += 1;
      if (!index) index = bullIdx;
    } else if (category === 'bearish') {
      bearIdx += 1;
      if (!index) index = bearIdx;
    } else {
      revIdx += 1;
      if (!index) index = revIdx;
    }

    const prefix = category === 'bullish' ? 'b' : category === 'bearish' ? 's' : 'r';
    const id = `${prefix}${index}`;

    const subRaw = stripInlineMarkdown(cells[1] ?? '');
    let reversalTag: MatrixPick['reversalTag'] | undefined;
    if (/peaking/i.test(subRaw)) reversalTag = 'Peaking';
    else if (/troughing/i.test(subRaw)) reversalTag = 'Troughing';

    const clusterMatch = subRaw.match(/\((C[1-8])[^)]*\)/i);
    const clusterCode = clusterMatch ? clusterMatch[1].toUpperCase() : 'C1';

    const subIndustry = subRaw
      .replace(/\[Reversing[^\]]*\]/gi, '')
      .replace(/\(\s*C[1-8][^)]*\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const proxies = stripInlineMarkdown(cells[2] ?? '');
    const macroTrigger = stripInlineMarkdown(cells[3] ?? '');
    const conviction = stripInlineMarkdown(cells[4] ?? 'Med');

    matrixPicks.push({
      id,
      category,
      index,
      ...(reversalTag ? { reversalTag } : {}),
      subIndustry,
      clusterCode,
      proxies,
      macroTrigger,
      conviction,
    });
  }

  return { matrixPicks };
}

function parseSection6(section6Text: string, matrixPicks: MatrixPick[]): MacroReport['section6'] {
  const bullets = collectListItems(section6Text);
  let bullCount = 0;
  let bearCount = 0;
  let revCount = 0;

  const capsules: TacticalCapsule[] = bullets.map((raw, idx) => {
    const number = idx + 1;
    let category: TacticalCapsule['category'] = 'bullish';
    if (raw.includes('🔴')) category = 'bearish';
    else if (raw.includes('🔄')) category = 'reversing';
    else if (raw.includes('🟢')) category = 'bullish';
    else if (idx >= 10) category = 'reversing';
    else if (idx >= 5) category = 'bearish';

    let catNum = 1;
    if (category === 'bullish') {
      bullCount += 1;
      catNum = bullCount;
    } else if (category === 'bearish') {
      bearCount += 1;
      catNum = bearCount;
    } else {
      revCount += 1;
      catNum = revCount;
    }

    const clean = stripStatusEmojis(stripInlineMarkdown(raw));
    const headSplit = raw.match(/^\*\*(.+?)\*\*\s*(.*)$/);
    const headerPart = headSplit
      ? stripStatusEmojis(stripInlineMarkdown(headSplit[1])).replace(/:$/, '').trim()
      : clean.split(':')[0].trim();
    const bodyPart = headSplit
      ? stripInlineMarkdown(headSplit[2])
      : clean.slice(clean.indexOf(':') + 1).trim();

    const clusterMatch = headerPart.match(/\((C[1-8])[^)]*\)/i);
    const clusterCode = clusterMatch ? clusterMatch[1].toUpperCase() : 'C1';

    let reversalTag: string | undefined;
    if (/peaking/i.test(headerPart)) reversalTag = 'Reversing Bearish: Peaking';
    else if (/troughing/i.test(headerPart)) reversalTag = 'Reversing Bullish: Troughing';

    const title = headerPart
      .replace(/\[[^\]]*(?:peaking|troughing)[^\]]*\]/gi, '')
      .replace(/\(\s*C[1-8][^)]*\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const whyMatch = bodyPart.match(
      /Why\s+Money\s+Is\s+Moving\s*:\s*(.+?)(?=\s*2\s+Signals|\s*Pair\s*(?:&|and)\s*Exit|$)/i
    );
    const sigMatch = bodyPart.match(
      /2\s+Signals(?:\s+to\s+Watch)?\s*:\s*(.+?)(?=\s*Pair\s*(?:&|and)\s*Exit|$)/i
    );
    const pairMatch = bodyPart.match(/Pair\s*(?:&|and)\s*Exit(?:\s+Tripwire)?\s*:\s*(.+)$/i);

    const thesis = whyMatch ? whyMatch[1].trim() : bodyPart;
    const leadingIndicators = sigMatch ? sigMatch[1].trim() : 'Monitor relative ratio and 50-DMA support.';
    const pairOffsetInvalidation = pairMatch ? pairMatch[1].trim() : 'Pair with opposite cluster leg.';

    const matchedPick =
      matrixPicks.find(
        (m) =>
          m.category === category &&
          m.clusterCode === clusterCode &&
          m.subIndustry.toLowerCase().includes(title.toLowerCase().slice(0, 10))
      ) ??
      matrixPicks.find(
        (m) => m.category === category && m.index === catNum
      );

    const id =
      matchedPick?.id ??
      `${category === 'bullish' ? 'b' : category === 'bearish' ? 's' : 'r'}${catNum}`;

    return {
      id,
      category,
      number,
      title,
      clusterCode,
      ...(reversalTag ? { reversalTag } : {}),
      thesis,
      leadingIndicators,
      pairOffsetInvalidation,
    };
  });

  return { capsules };
}

function parseSection7(section7Text: string): MacroReport['section7'] {
  const items = collectListItems(section7Text);
  const killSwitches: KillSwitch[] = items.map((raw, idx) => {
    const clean = stripStatusEmojis(stripInlineMarkdown(raw));
    const colonIdx = clean.indexOf(':');
    const category = colonIdx > 0 ? clean.slice(0, colonIdx).trim() : `Kill-Switch ${idx + 1}`;
    const rest = colonIdx > 0 ? clean.slice(colonIdx + 1).trim() : clean;
    const arrowParts = rest.split(/\s*(?:->|→)\s*/);
    const triggerCondition = arrowParts[0]?.trim() || rest;
    const prescribedAction =
      arrowParts.slice(1).join(' -> ').trim() || 'Reduce beta exposure immediately and rotate to defensive T-bills.';

    return {
      number: idx + 1,
      category,
      triggerCondition,
      prescribedAction,
    };
  });

  return { killSwitches };
}

export function parseMacroMarkdownReport(rawInput: string): MacroReport {
  const cleanedMarkdown = sanitizeMacroOutput(rawInput);
  const { preamble, sections } = splitSections(cleanedMarkdown);

  const section1 = parseSection1(sections[1] ?? '', preamble);
  const section2 = parseSection2(sections[2] ?? '', section1.baselineMetrics);
  const section3 = parseSection3(sections[3] ?? '');
  const section4 = parseSection4(sections[4] ?? '');
  const section5 = parseSection5(sections[5] ?? '');
  const section6 = parseSection6(sections[6] ?? '', section5.matrixPicks);
  const section7 = parseSection7(sections[7] ?? '');

  return {
    id: `report-${Date.now()}`,
    createdAt: new Date().toISOString(),
    sourceLabel: 'Parsed Report',
    promptSnippet: 'Direct report visualization',
    rawMarkdown: cleanedMarkdown,
    sources: [],
    section1,
    section2,
    section3,
    section4,
    section5,
    section6,
    section7,
  };
}
