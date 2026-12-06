import { describe, it, expect } from 'vitest';
import {
  blockContentMarkdownToTex,
  buildTexDocument,
  buildMarkdownDocument
} from '../document';

describe('export document logic', () => {
  describe('blockContentMarkdownToTex', () => {
    it('converts citations to \\cite{}', () => {
      const input = 'As seen in [@key1] and [@key2].';
      expect(blockContentMarkdownToTex(input)).toBe('As seen in \\cite{key1} and \\cite{key2}.');
    });

    it('converts both citation syntaxes to \\cite{}', () => {
      expect(blockContentMarkdownToTex('A [@k1] B [^k2].')).toBe('A \\cite{k1} B \\cite{k2}.');
      expect(blockContentMarkdownToTex('[@k1; @k2] and [^k1][^k2]')).toBe('\\cite{k1,k2} and \\cite{k1,k2}');
    });

    it('keeps pandoc locators as the \\cite optional argument', () => {
      expect(blockContentMarkdownToTex('[@k1, p. 42]')).toBe('\\cite[p. 42]{k1}');
    });

    it('leaves real footnotes, code and existing \\cite untouched', () => {
      const input = 'Claim[^note] [^k1] `[@code]` \\cite{k2}\n\n[^note]: Footnote.';
      expect(blockContentMarkdownToTex(input)).toBe(
        'Claim[^note] \\cite{k1} `[@code]` \\cite{k2}\n\n[^note]: Footnote.',
      );
    });

    it('uses article-level footnote labels when given', () => {
      expect(blockContentMarkdownToTex('Claim[^note]', { footnoteLabels: new Set(['note']) })).toBe('Claim[^note]');
    });

    it('converts markdown images to LaTeX figure environment', () => {
      const input = '![Figure Caption](image.png){#fig:1 width=0.5}';
      const output = blockContentMarkdownToTex(input);
      expect(output).toContain('\\begin{figure}[htbp]');
      expect(output).toContain('\\includegraphics[width=0.5\\linewidth]{image.png}');
      expect(output).toContain('\\caption{Figure Caption}');
      expect(output).toContain('\\label{fig:1}');
    });

    it('converts $$ display math to equation environment', () => {
      const input = `$$
E = mc^2
$$`;
      const output = blockContentMarkdownToTex(input);
      expect(output).toContain('\\begin{equation}');
      expect(output).toContain('E = mc^2');
      expect(output).toContain('\\end{equation}');
    });
  });

  describe('buildTexDocument', () => {
    it('builds a full LaTeX document snippet with sections', () => {
      const blocks = [
        { level: 1 as const, heading: 'Intro', content: 'Text [@k1]' }
      ];
      const bib = [{ key: 'k1', rawBibtex: '', author: 'A', title: 'T', year: '2020' }];
      const result = buildTexDocument(blocks, bib);
      expect(result.content).toContain('\\documentclass{article}');
      expect(result.content).toContain('\\begin{document}');
      expect(result.content).toContain('\\section{Intro}');
      expect(result.content).toContain('\\cite{k1}');
      expect(result.content).toContain('\\bibliographystyle{ieeetr}');
      expect(result.content).toContain('\\bibliography{references}');
      expect(result.content).toContain('\\end{document}');
    });
  });

  describe('buildTexDocument footnotes', () => {
    it('does not convert a footnote defined in another block', () => {
      const blocks = [
        { level: 1 as const, heading: 'Intro', content: 'Claim[^note] and [^k1]' },
        { level: 1 as const, heading: 'Notes', content: '[^note]: Footnote.' },
      ];
      const result = buildTexDocument(blocks, []);
      expect(result.content).toContain('Claim[^note] and \\cite{k1}');
    });
  });

  describe('buildMarkdownDocument', () => {
    it('builds a markdown document with references', () => {
      const blocks = [
        { level: 1 as const, heading: 'Intro', content: 'Text \\cite{k1}' }
      ];
      const bib = [{ key: 'k1', rawBibtex: '', author: 'A', title: 'T', year: '2020' }];
      const result = buildMarkdownDocument(blocks, bib);
      expect(result.content).toContain('---');
      expect(result.content).toContain('bibliography: references.bib');
      expect(result.content).toContain('# Intro');
      expect(result.content).toContain('Text [@k1]');
      expect(result.content).toContain('## References');
    });

    it('does not rewrite [^key] in markdown export', () => {
      const blocks = [{ level: 1 as const, heading: 'Intro', content: 'Text [^k1] and [@k2]' }];
      const result = buildMarkdownDocument(blocks, []);
      expect(result.content).toContain('Text [^k1] and [@k2]');
    });
  });
});
