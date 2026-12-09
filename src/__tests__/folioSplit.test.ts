import { describe, expect, it } from 'vitest';
import { detectChapters } from '../services/folioSplit/chapters';
import { detectPageDecision } from '../services/folioSplit/detection';
import { detectFolioLanguage, normalizeFolioText, reconstructLine } from '../services/folioSplit/language';
import type { FolioLine, FolioPage } from '../services/folioSplit/types';

function makePage(pageNumber: number, lines: FolioLine[], text?: string): FolioPage {
  return {
    pageNumber,
    width: 600,
    height: 800,
    lines,
    text: text ?? lines.map((line) => line.text).join('\n'),
  };
}

function line(text: string, top: number, fontSize = 12, x0 = 50, x1 = 550): FolioLine {
  return { text, top, fontSize, x0, x1 };
}

describe('FolioSplit chapter detection', () => {
  it('detects English Roman-numeral chapters and extracts a subtitle below the header', () => {
    const chapters = detectChapters([
      makePage(1, [
        line('CHAPTER I', 80),
        line('The Old City', 120),
        line('The city was built beside the river.', 170),
      ]),
      makePage(2, [line('CHAPTER II', 70), line('New Trade', 100), line('Commerce grew.', 150)]),
    ], 'en');

    expect(chapters).toHaveLength(2);
    expect(chapters[0]).toMatchObject({ number: 1, title: 'The Old City', startPage: 1, endPage: 1 });
    expect(chapters[1]).toMatchObject({ number: 2, title: 'New Trade', startPage: 2 });
  });

  it('detects Persian ordinals and Arabic-Indic numerals with titles above and below', () => {
    const chapters = detectChapters([
      makePage(1, [
        line('عوامل کلی تمدن', 60),
        line('فصل اول', 100),
        line('نخستین متن فصل', 150),
      ]),
      makePage(2, [
        line('فصل ۱', 60),
        line('عنوان فصل دوم', 100),
        line('متن فصل دوم', 150),
      ]),
      makePage(3, [line('فصل بیست و دوم', 60), line('ادامه', 110)]),
    ], 'fa');

    expect(chapters).toHaveLength(3);
    expect(chapters[0]).toMatchObject({ number: 1, title: 'عوامل کلی تمدن' });
    expect(chapters[1]).toMatchObject({ number: 1, title: 'عنوان فصل دوم' });
    expect(chapters[2]).toMatchObject({ number: 22 });
  });

  it('stops detection at Persian back matter and before the next book divider', () => {
    const chapters = detectChapters([
      makePage(1, [line('فصل اول', 70), line('بخش نخست', 110)]),
      makePage(2, [line('فصل دوم', 70), line('عنوان بخش دوم', 110)]),
      makePage(3, [line('کتاب دوم', 50), line('فصل اول', 90)]),
      makePage(4, [line('یادداشت‌ها', 50), line('فصل سوم', 90)]),
    ], 'fa');
    expect(chapters.map((chapter) => chapter.startPage)).toEqual([1, 2]);
  });
});

describe('FolioSplit page decisions', () => {
  const options = { footnoteDelta: 1.5, stripFootnotes: true };

  it('partially masks footnotes below retained body prose', () => {
    const page = makePage(1, [
      line('The account continued across the page.', 100),
      line('This is still ordinary body prose.', 160),
      line('1. A smaller explanatory footnote.', 690, 9, 50, 390),
      line('2. A second footnote.', 720, 9, 50, 370),
    ]);

    expect(detectPageDecision(page, 12, 'ltr', [], options)).toMatchObject({
      kind: 'partial',
      poemPreserved: false,
    });
  });

  it('drops a flush-margin continuation page containing only footnotes', () => {
    const page = makePage(1, [
      line('I. The continuation of a previous note.', 680, 9, 45, 390),
      line('II. Another continuation note.', 715, 9, 45, 380),
    ]);
    expect(detectPageDecision(page, 12, 'ltr', [], options).kind).toBe('dropped');
  });

  it('preserves a smaller indented poem when numerals occur mid-line', () => {
    const page = makePage(1, [
      line('Ordinary body text continues here.', 120),
      line('The poem begins below the paragraph.', 180),
      line('I walked beside the old road.', 680, 10, 90, 430),
      line('And read ۱ stories by the fire.', 710, 10, 95, 445),
    ]);
    expect(detectPageDecision(page, 12, 'ltr', [], options)).toMatchObject({
      kind: 'clean',
      poemPreserved: true,
    });
  });
});

describe('FolioSplit bilingual text helpers', () => {
  it('normalizes Arabic variants without removing the Persian ZWNJ', () => {
    expect(normalizeFolioText('ي ك می\u200Cشود')).toBe('ی ک می\u200Cشود');
    expect(detectFolioLanguage('فصل اول تمدن')).toBe('fa');
  });

  it('orders RTL spans by position without reversing embedded Latin text', () => {
    const spans = [
      line('(civitas)', 30, 12, 100, 150),
      line('تمدن', 30, 12, 200, 245),
    ];
    expect(reconstructLine(spans, 'rtl')).toBe('تمدن (civitas)');
  });
});
