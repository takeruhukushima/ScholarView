import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useWorkspaceCitations } from '../useWorkspaceCitations';

describe('useWorkspaceCitations hook', () => {
  const mockFiles = [
    { id: 'f1', name: 'ref.bib', kind: 'file' as const, content: '@article{key1, title={Title 1}}', parentId: null, sortOrder: 0, lastModified: '' }
  ];
  const mockSetEditorBlocks = vi.fn();
  const mockTextareaRefs = { current: {} };

  const defaultProps = {
    files: mockFiles,
    activeFileId: 'f2',
    articleBibliography: [],
    sourceText: 'Text with [@key1]',
    isImageWorkspaceFile: false,
    setEditorBlocks: mockSetEditorBlocks,
    textareaRefs: mockTextareaRefs as unknown as React.MutableRefObject<Record<string, HTMLTextAreaElement | null>>,
  };

  it('triggers citation menu on @ pattern', () => {
    const { result } = renderHook(() => useWorkspaceCitations(defaultProps));

    act(() => {
      result.current.updateCitationMenu('block1', 'Reference @', 11);
    });

    expect(result.current.citationMenu).not.toBeNull();
    expect(result.current.citationMenu?.query).toBe('');
  });

  it('filters citation entries based on query', () => {
    const { result } = renderHook(() => useWorkspaceCitations(defaultProps));

    act(() => {
      result.current.updateCitationMenu('block1', '@key', 4);
    });

    expect(result.current.filteredCitationEntries).toHaveLength(1);
    expect(result.current.filteredCitationEntries[0].key).toBe('key1');
  });

  it('updates citationMenuIndex', () => {
    const { result } = renderHook(() => useWorkspaceCitations(defaultProps));

    expect(result.current.citationMenuIndex).toBe(0);

    act(() => {
      result.current.setCitationMenuIndex(1);
    });

    expect(result.current.citationMenuIndex).toBe(1);
  });

  it('resolves bibliography from source text', () => {
    const { result } = renderHook(() => useWorkspaceCitations(defaultProps));
    expect(result.current.resolvedBibliography).toHaveLength(1);
    expect(result.current.resolvedBibliography[0].key).toBe('key1');
  });

  it('uses project CSL-JSON as canonical citation data', () => {
    const jsonFile = {
      id: 'json',
      name: 'references.json',
      kind: 'file' as const,
      content: '[{"id":"json-key","type":"book","title":"JSON Book"}]',
      parentId: null,
      sortOrder: 0,
      lastModified: '',
    };
    const { result } = renderHook(() => useWorkspaceCitations({
      ...defaultProps,
      files: [jsonFile],
      sourceText: 'See [@json-key]',
    }));
    expect(result.current.projectBibEntries[0]).toMatchObject({
      key: 'json-key',
      title: 'JSON Book',
    });
    expect(result.current.projectBibEntries[0].rawBibtex).toContain('scholarviewcsl');
  });
  it('inserts [^key] when the menu was opened with [^', () => {
    const setEditorBlocks = vi.fn();
    const { result } = renderHook(() => useWorkspaceCitations({ ...defaultProps, setEditorBlocks }));

    act(() => {
      result.current.updateCitationMenu('block1', 'See [^ke', 8);
    });
    expect(result.current.citationMenu?.format).toBe('footnote');

    act(() => {
      result.current.applyCitationSuggestion(result.current.filteredCitationEntries[0]);
    });
    const updater = setEditorBlocks.mock.calls[0][0] as (blocks: { id: string; kind: string; text: string }[]) => { text: string }[];
    expect(updater([{ id: 'block1', kind: 'paragraph', text: 'See [^ke' }])[0].text).toBe('See [^key1]');
  });

  it('resolves [^key] citations and ignores defined footnotes', () => {
    const { result } = renderHook(() => useWorkspaceCitations({
      ...defaultProps,
      sourceText: 'Text[^note] with [^key1] and [@key1]\n\n[^note]: footnote',
    }));
    expect(result.current.resolvedBibliography.map((entry) => entry.key)).toEqual(['key1']);
    expect(result.current.citationNumberByKey.get('key1')).toBe(1);
    expect(result.current.missingCitationKeys).toEqual([]);
    expect(result.current.footnoteLabels.has('note')).toBe(true);
  });
});
