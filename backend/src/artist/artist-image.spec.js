import {
  FALLBACK_AVATARS,
  LEGACY_ARTIST_AVATAR,
  isStoredAvatarUrl,
  lookupDeezerAvatar,
  normalizeArtistName,
  pickFallbackAvatar,
  resolveStoredAvatar,
  uploadArtistAvatar,
} from './artist-image';

describe('artist-image', () => {
  describe('normalizeArtistName', () => {
    it('ignores case, punctuation and accents', () => {
      expect(normalizeArtistName("Lil' Romeo")).toBe('lilromeo');
      expect(normalizeArtistName('R.E.M.')).toBe('rem');
      expect(normalizeArtistName('Beyoncé')).toBe('beyonce');
    });
  });

  describe('pickFallbackAvatar', () => {
    it('always returns the same pool image for the same name', () => {
      const first = pickFallbackAvatar('Erykah Badu');
      expect(pickFallbackAvatar('Erykah Badu')).toBe(first);
      expect(FALLBACK_AVATARS).toContain(first);
    });

    it('returns different images for different artists', () => {
      expect(pickFallbackAvatar('Erykah Badu')).not.toBe(
        pickFallbackAvatar('Slick Rick'),
      );
    });
  });

  describe('resolveStoredAvatar', () => {
    it('replaces the shared legacy placeholder', () => {
      const resolved = resolveStoredAvatar('Slick Rick', LEGACY_ARTIST_AVATAR);
      expect(resolved).not.toBe(LEGACY_ARTIST_AVATAR);
      expect(FALLBACK_AVATARS).toContain(resolved);
    });

    it('replaces missing or malformed avatars', () => {
      expect(FALLBACK_AVATARS).toContain(
        resolveStoredAvatar('Slick Rick', null),
      );
      expect(FALLBACK_AVATARS).toContain(
        resolveStoredAvatar('Slick Rick', '/avatars/slick.png'),
      );
    });

    it('keeps a real avatar untouched', () => {
      const url = 'https://cdn-images.dzcdn.net/images/artist/abc/500x500.jpg';
      expect(resolveStoredAvatar('Slick Rick', url)).toBe(url);
    });
  });

  describe('isStoredAvatarUrl', () => {
    it('only accepts URLs from the configured storage bucket', () => {
      expect(
        isStoredAvatarUrl(
          'http://127.0.0.1:9000/scripting-language/images/avatars/abc.jpg',
        ),
      ).toBe(true);
      expect(
        isStoredAvatarUrl(
          'https://cdn-images.dzcdn.net/images/artist/abc/500x500.jpg',
        ),
      ).toBe(false);
      expect(isStoredAvatarUrl(null)).toBe(false);
    });
  });

  describe('uploadArtistAvatar', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('leaves an avatar that is already in storage untouched', async () => {
      const url =
        'http://127.0.0.1:9000/scripting-language/images/avatars/abc.jpg';
      const fetchSpy = jest.spyOn(globalThis, 'fetch');

      await expect(uploadArtistAvatar('abc', url)).resolves.toBe(url);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('lookupDeezerAvatar', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('returns the photo of an exact artist match', async () => {
      const photo =
        'https://cdn-images.dzcdn.net/images/artist/abc/500x500.jpg';
      jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            {
              name: 'Romeo Santos',
              picture_big: 'https://example.com/wrong.jpg',
            },
            { name: "Lil' Romeo", picture_big: photo },
          ],
        }),
      });

      await expect(lookupDeezerAvatar('Lil Romeo')).resolves.toBe(photo);
    });

    it('ignores matches with a missing photo', async () => {
      jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            { name: 'New York Rappers', picture_big: 'https://x/artist//' },
          ],
        }),
      });

      await expect(lookupDeezerAvatar('New York Rappers')).resolves.toBeNull();
    });

    it('does not fail when the lookup request fails', async () => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('network down'));

      await expect(lookupDeezerAvatar('Slick Rick')).resolves.toBeNull();
    });
  });
});
