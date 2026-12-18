import { describe, expect, it } from 'vitest';
import { applyBionicFormatting, getBionicPrefixLength } from '../src/lib/bionic';

describe('bionic reading formatting', () => {
  it('computes fixation prefix lengths across word lengths', () => {
    expect(getBionicPrefixLength('a')).toBe(1);
    expect(getBionicPrefixLength('to')).toBe(1);
    expect(getBionicPrefixLength('the')).toBe(2);
    expect(getBionicPrefixLength('read')).toBe(2);
    expect(getBionicPrefixLength('server')).toBe(3);
    expect(getBionicPrefixLength('architecture')).toBe(6);
  });

  it('wraps word prefixes in paragraphs while skipping code blocks and headings', () => {
    const input =
      '<h2>Heading Title</h2><p>Reading <code>USER#sub</code> stays fast.</p><pre><code>const x = 1;</code></pre>';
    const output = applyBionicFormatting(input);

    expect(output).toContain('<h2>Heading Title</h2>');
    expect(output).toContain('<b class="omni-bionic-lead">Rea</b>ding');
    expect(output).toContain('<code>USER#sub</code>');
    expect(output).toContain('<b class="omni-bionic-lead">st</b>ays');
    expect(output).toContain('<pre><code>const x = 1;</code></pre>');
  });
});
