import { describe, expect, it } from 'vitest';
import type { AlignedSegment } from '../types/corpus';
import {
  deleteRow,
  filterSegments,
  insertEmptyRowAfter,
  mergeRowDown,
  shiftCell,
  splitRow,
} from '../utils/proofreadOps';

describe('Interactive Proofreading Row Operations', () => {
  const segments: AlignedSegment[] = [
    { id: 's1', chunkIndex: 0, en: 'First EN', fa: 'اولین FA', confidence: 'high' },
    { id: 's2', chunkIndex: 0, en: 'Second EN', fa: 'دومین FA', confidence: 'medium' },
    { id: 's3', chunkIndex: 0, en: 'Third EN', fa: 'سومین FA', confidence: 'low' },
  ];

  it('merges both sides down', () => {
    const merged = mergeRowDown(segments, 0, 'both');
    expect(merged.length).toBe(2);
    expect(merged[0].en).toBe('First EN Second EN');
    expect(merged[0].fa).toBe('اولین FA دومین FA');
  });

  it('merges only EN down', () => {
    const merged = mergeRowDown(segments, 0, 'en');
    expect(merged[0].en).toBe('First EN Second EN');
    expect(merged[0].fa).toBe('اولین FA');
    expect(merged[1].en).toBe('');
    expect(merged[1].fa).toBe('دومین FA');
  });

  it('shifts only FA cell up/down to fix alignment drift', () => {
    const shifted = shiftCell(segments, 1, 'fa', 'up');
    expect(shifted[0].en).toBe('First EN');
    expect(shifted[0].fa).toBe('دومین FA');
    expect(shifted[1].en).toBe('Second EN');
    expect(shifted[1].fa).toBe('اولین FA');
  });

  it('splits a row into two aligned segments', () => {
    const longRow: AlignedSegment[] = [
      { id: 's1', chunkIndex: 0, en: 'Part 1. Part 2.', fa: 'بخش ۱. بخش ۲.', confidence: 'high' },
    ];
    const split = splitRow(longRow, 0, 'both');
    expect(split.length).toBe(2);
    expect(split[0].en).toBe('Part 1.');
    expect(split[1].en).toBe('Part 2.');
  });

  it('inserts empty row and deletes row', () => {
    const inserted = insertEmptyRowAfter(segments, 0);
    expect(inserted.length).toBe(4);
    expect(inserted[1].en).toBe('');

    const deleted = deleteRow(inserted, 1);
    expect(deleted.length).toBe(3);
  });

  it('filters segments by confidence and search query', () => {
    const lowOnly = filterSegments(segments, 'low', '');
    expect(lowOnly.length).toBe(1);
    expect(lowOnly[0].segment.id).toBe('s3');

    const searchMatch = filterSegments(segments, 'all', 'دومین');
    expect(searchMatch.length).toBe(1);
    expect(searchMatch[0].segment.id).toBe('s2');
  });
});
