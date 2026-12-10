import { describe, expect, it } from 'vitest';
import { supportsThinkingLevel } from '../services/db';

describe('Gemini model capabilities', () => {
  it('disables thinking configuration for Gemma model IDs', () => {
    expect(supportsThinkingLevel('gemma-4-26b-a4b-it')).toBe(false);
    expect(supportsThinkingLevel('google/gemma-3-27b-it')).toBe(false);
  });

  it('keeps thinking configuration enabled for supported Gemini models', () => {
    expect(supportsThinkingLevel('gemini-3.5-flash-lite')).toBe(true);
    expect(supportsThinkingLevel('gemini-4-hydrogen')).toBe(true);
  });
});
