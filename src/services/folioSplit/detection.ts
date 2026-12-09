import type { FolioLine, FolioPage, PageDecision } from './types';

const FOOTNOTE_MARKER = /^(?:\[\s*[0-9۰-۹٠-٩]+\s*\]|[0-9۰-۹٠-٩]{1,3}[.)\]:]|[IVXLCDM]{1,9}[.)\]:])\s+/i;

export function detectHorizontalRules(operatorList: {
  fnArray: number[];
  argsArray: unknown[][];
}, ops: Record<string, number>, pageWidth: number): number[] {
  const rules: number[] = [];
  let lineWidth = 1;
  for (let index = 0; index < operatorList.fnArray.length; index++) {
    const operation = operatorList.fnArray[index];
    const args = operatorList.argsArray[index] ?? [];
    if (operation === ops.setLineWidth && typeof args[0] === 'number') {
      lineWidth = args[0];
    }
    if (operation !== ops.constructPath || !Array.isArray(args[1])) continue;
    const path = args[1] as unknown[];
    let moveX: number | null = null;
    let moveY: number | null = null;
    for (let pathIndex = 0; pathIndex < path.length; pathIndex++) {
      const command = path[pathIndex];
      if (command === ops.moveTo && typeof path[pathIndex + 1] === 'number' && typeof path[pathIndex + 2] === 'number') {
        moveX = path[++pathIndex] as number;
        moveY = path[++pathIndex] as number;
      } else if (
        command === ops.lineTo &&
        moveX !== null &&
        moveY !== null &&
        typeof path[pathIndex + 1] === 'number' &&
        typeof path[pathIndex + 2] === 'number'
      ) {
        const x = path[++pathIndex] as number;
        const y = path[++pathIndex] as number;
        if (Math.abs(y - moveY) <= Math.max(1.5, lineWidth * 1.5) && Math.abs(x - moveX) >= pageWidth * 0.18) {
          rules.push((moveY + y) / 2);
        }
        moveX = x;
        moveY = y;
      }
    }
  }
  return rules;
}

function isFootnoteLine(
  line: FolioLine,
  bodyFontSize: number,
  footnoteDelta: number,
  horizontalRules: number[],
  pageHeight: number
): boolean {
  const smallerType = line.fontSize > 0 && line.fontSize <= bodyFontSize - footnoteDelta;
  const directlyBelowRule = horizontalRules.some((rule) => {
    const ruleTop = pageHeight - rule;
    return ruleTop <= line.top && line.top - ruleTop <= Math.max(20, line.fontSize * 2.5);
  });
  return smallerType && (FOOTNOTE_MARKER.test(line.text.trim()) || directlyBelowRule);
}

function isPoemLike(
  line: FolioLine,
  page: FolioPage,
  direction: 'ltr' | 'rtl',
  bodyFontSize: number,
  bodyMargins: { left: number; right: number }
): boolean {
  const inset = direction === 'ltr'
    ? line.x0 > bodyMargins.left + 12
    : line.x1 < page.width - bodyMargins.right - 12;
  const narrow = line.x1 - line.x0 < page.width * 0.72;
  const reducedType = line.fontSize > 0 && line.fontSize < bodyFontSize;
  return (inset || narrow) && reducedType && !FOOTNOTE_MARKER.test(line.text.trim());
}

export function detectPageDecision(
  page: FolioPage,
  bodyFontSize: number,
  direction: 'ltr' | 'rtl',
  horizontalRules: number[] = [],
  options: { footnoteDelta: number; stripFootnotes: boolean },
  bodyMargins: { left: number; right: number } = { left: page.width * 0.08, right: page.width * 0.08 }
): PageDecision {
  if (!options.stripFootnotes) {
    return { kind: 'clean', cutLine: null, reason: 'Footnote stripping is disabled.', poemPreserved: false };
  }

  const bodyLines = page.lines.filter((line) => line.fontSize >= bodyFontSize * 0.82 && line.text.trim().length > 2);
  const footnoteIndexes = page.lines
    .map((line, index) => isFootnoteLine(line, bodyFontSize, options.footnoteDelta, horizontalRules, page.height) ? index : -1)
    .filter((index) => index >= 0);

  const proseLines = bodyLines.filter((line) => /[.!?؟؛。]|\s/.test(line.text.trim()));
  const hasBodyProse = proseLines.length > 0;
  const lastBodyLineIndex = page.lines.reduce((lastIndex, line, index) =>
    line.fontSize >= bodyFontSize * 0.82 && /[.!?؟؛。]|\s/.test(line.text.trim()) ? index : lastIndex, -1
  );
  const footnotesAfterLastBody = footnoteIndexes.filter((index) => index > lastBodyLineIndex);
  if (hasBodyProse && footnotesAfterLastBody.length > 0) {
    const firstFootnote = page.lines[footnotesAfterLastBody[0]];
    const rule = horizontalRules
      .map((y) => page.height - y)
      .filter((top) => top >= 0 && top < firstFootnote.top)
      .sort((left, right) => right - left)[0];
    const cutLine = rule ?? Math.max(0, firstFootnote.top - firstFootnote.fontSize * 0.65);
    return {
      kind: 'partial',
      cutLine,
      reason: 'Body prose is retained; the smaller-font footnote block is masked.',
      poemPreserved: false,
    };
  }

  const allSmaller = page.lines.length > 0 &&
    page.lines.every((line) => line.fontSize <= bodyFontSize - options.footnoteDelta);
  const hasLeadingFootnote = page.lines.some((line) =>
    isFootnoteLine(line, bodyFontSize, options.footnoteDelta, horizontalRules, page.height)
  );
  const flushMarginContinuation = page.lines.some((line) =>
    direction === 'ltr'
      ? line.x0 <= Math.min(page.width * 0.12, (bodyMargins.left || page.width * 0.08) + 12)
      : line.x1 >= Math.max(page.width * 0.88, page.width - (bodyMargins.right || page.width * 0.08) - 12)
  );
  const poemPreserved = page.lines.some((line) => isPoemLike(line, page, direction, bodyFontSize, bodyMargins));

  if (!hasBodyProse && allSmaller && hasLeadingFootnote && flushMarginContinuation) {
    return {
      kind: 'dropped',
      cutLine: 0,
      reason: 'Footnote-only continuation page has no body prose.',
      poemPreserved: false,
    };
  }
  if (poemPreserved) {
    return { kind: 'clean', cutLine: null, reason: 'Indented or narrow reduced-type verse is protected.', poemPreserved: true };
  }
  return { kind: 'clean', cutLine: null, reason: 'No confident footnote block was detected.', poemPreserved: false };
}

export function detectPageNumbers(lines: FolioLine[]): Set<number> {
  const pageNumbers = new Set<number>();
  lines.forEach((line, index) => {
    if (/^\s*[-–—[\]()]*\s*(?:page\s*)?[0-9۰-۹٠-٩]{1,5}\s*[-–—[\]()]*\s*$/i.test(line.text)) {
      pageNumbers.add(index);
    }
  });
  return pageNumbers;
}
