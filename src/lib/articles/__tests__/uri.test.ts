import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  buildArticleUri,
  buildArticlePath,
  buildScholarViewArticleUrl,
  buildBskyPostUrl,
  parseArticleUri,
  extractQuoteFromExternalUri,
  extractDidAndRkey,
  getPublicBaseUrl,
  buildArticleUrl,
  buildArticleEditPath,
  matchArticlePathSegments,
  safeDecodeRouteParam,
} from '../uri';

describe('uri logic', () => {
  const did = 'did:plc:123';
  const rkey = 'abc-123';

  describe('buildArticleUri', () => {
    it('builds correct at-uri', () => {
      expect(buildArticleUri(did, rkey)).toBe(`at://${did}/sci.peer.article/${rkey}`);
    });
  });

  describe('buildArticlePath', () => {
    it('builds internal path with dynamic segments', () => {
      const path = buildArticlePath(did, rkey);
      expect(path).toBe(`/article/${did}/${rkey}`);
    });
  });

  describe('buildScholarViewArticleUrl', () => {
    it('builds external viewer URL', () => {
      const url = buildScholarViewArticleUrl(did, rkey);
      const baseUrl = getPublicBaseUrl();
      expect(url).toBe(`${baseUrl}/article/${did}/${rkey}`);
    });

    it('includes quote if provided', () => {
      const url = buildScholarViewArticleUrl(did, rkey, 'my-quote');
      expect(url).toContain('quote=my-quote');
    });
  });

  describe('parseArticleUri', () => {
    it('parses valid article uri', () => {
      const uri = `at://${did}/sci.peer.article/${rkey}`;
      const result = parseArticleUri(uri);
      expect(result).toEqual({ did, rkey });
    });

    it('returns null for different collection', () => {
      const uri = `at://${did}/app.bsky.feed.post/${rkey}`;
      expect(parseArticleUri(uri)).toBeNull();
    });

    it('returns null for invalid uri', () => {
      expect(parseArticleUri('not-a-uri')).toBeNull();
    });
  });

  describe('extractQuoteFromExternalUri', () => {
    it('extracts quote from search params', () => {
      const uri = 'https://example.com/article/did/rkey?quote=abc-123';
      expect(extractQuoteFromExternalUri(uri)).toBe('abc-123');
    });

    it('returns null if no quote', () => {
      const uri = 'https://example.com/article/did/rkey';
      expect(extractQuoteFromExternalUri(uri)).toBeNull();
    });
  });

  describe('extractDidAndRkey', () => {
    it('extracts from AT URI', () => {
      const query = `at://${did}/sci.peer.article/${rkey}`;
      expect(extractDidAndRkey(query)).toEqual({ did, rkey });
    });

    it('extracts from ScholarView URL', () => {
      const query = `https://scholar-view.vercel.app/article/${did}/${rkey}`;
      expect(extractDidAndRkey(query)).toEqual({ did, rkey });
    });

    it('returns null for random text', () => {
      expect(extractDidAndRkey('hello world')).toBeNull();
    });
  });

  describe('buildBskyPostUrl', () => {
    it('converts valid post AT URI to bsky.app URL', () => {
      const uri = 'at://did:plc:123/app.bsky.feed.post/abc';
      expect(buildBskyPostUrl(uri)).toBe('https://bsky.app/profile/did:plc:123/post/abc');
    });

    it('returns null for non-post collection', () => {
      const uri = 'at://did:plc:123/sci.peer.article/abc';
      expect(buildBskyPostUrl(uri)).toBeNull();
    });

    it('returns null for invalid URI', () => {
      expect(buildBskyPostUrl('not-a-uri')).toBeNull();
    });
  });

  describe('subpath deployments (GitHub Pages)', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it('keeps the base path in public article URLs', () => {
      expect(buildArticleUrl('https://takeruhukushima.github.io/ScholarView', did, rkey, 'q')).toBe(
        `https://takeruhukushima.github.io/ScholarView/article/${did}/${rkey}?quote=q`,
      );
      expect(buildArticleUrl('https://takeruhukushima.github.io/ScholarView/', did, rkey)).toBe(
        `https://takeruhukushima.github.io/ScholarView/article/${did}/${rkey}`,
      );
      expect(buildArticleUrl('https://scholar-view.vercel.app', did, rkey)).toBe(
        `https://scholar-view.vercel.app/article/${did}/${rkey}`,
      );
    });

    it('uses NEXT_PUBLIC_PUBLIC_URL including its path for shareable URLs', async () => {
      vi.stubEnv('NEXT_PUBLIC_PUBLIC_URL', 'https://takeruhukushima.github.io/ScholarView/');
      vi.resetModules();
      const mod = await import('../uri');
      expect(mod.getPublicBaseUrl()).toBe('https://takeruhukushima.github.io/ScholarView');
      expect(mod.buildScholarViewArticleUrl(did, rkey)).toBe(
        `https://takeruhukushima.github.io/ScholarView/article/${did}/${rkey}`,
      );
    });

    it('falls back to origin + base path in the browser', async () => {
      vi.stubEnv('NEXT_PUBLIC_PUBLIC_URL', '');
      vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/ScholarView');
      vi.resetModules();
      const mod = await import('../uri');
      expect(mod.getPublicBaseUrl()).toBe(`${window.location.origin}/ScholarView`);
    });

    it('routes internal navigation to the static query pages', async () => {
      vi.stubEnv('NEXT_PUBLIC_STATIC_EXPORT', '1');
      vi.resetModules();
      const mod = await import('../uri');
      expect(mod.buildArticlePath(did, rkey)).toBe('/article/?did=did%3Aplc%3A123&rkey=abc-123');
      expect(mod.buildArticleEditPath(did, rkey)).toBe(
        '/article/edit/?did=did%3Aplc%3A123&rkey=abc-123',
      );
      // Shareable URLs keep the canonical path format.
      expect(mod.buildArticleUrl('https://h/ScholarView', did, rkey)).toBe(
        `https://h/ScholarView/article/${did}/${rkey}`,
      );
    });

    it('keeps dynamic paths on server builds', () => {
      expect(buildArticleEditPath(did, rkey)).toBe(`/article/${did}/${rkey}/edit`);
    });

    it('extracts did/rkey from subpath and query URLs', () => {
      expect(
        extractDidAndRkey(`https://takeruhukushima.github.io/ScholarView/article/${did}/${rkey}`),
      ).toEqual({ did, rkey });
      expect(
        extractDidAndRkey(
          'https://takeruhukushima.github.io/ScholarView/article/?did=did%3Aplc%3A123&rkey=abc-123',
        ),
      ).toEqual({ did, rkey });
      expect(extractDidAndRkey('https://example.com/a/b/article/x/y')).toBeNull();
    });

    it('matches article path segments at root or under one base segment', () => {
      expect(matchArticlePathSegments(`/article/${did}/${rkey}`)).toEqual({ did, rkey });
      expect(matchArticlePathSegments(`/ScholarView/article/${did}/${rkey}/edit`)).toEqual({ did, rkey });
      expect(matchArticlePathSegments('/article/edit/x')).toBeNull();
      expect(matchArticlePathSegments('/article/')).toBeNull();
    });

    it('decodes route params safely', () => {
      expect(safeDecodeRouteParam('did%253Aplc%253Ax', 2)).toBe('did:plc:x');
      expect(safeDecodeRouteParam('did%3Aplc%3Ax')).toBe('did:plc:x');
      expect(safeDecodeRouteParam('bad%E0%A4%A', 2)).toBe('bad%E0%A4%A');
    });
  });
});
