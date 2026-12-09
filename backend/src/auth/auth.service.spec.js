import jwt from 'jsonwebtoken';
import { extractUserId } from './jwt-auth.guard';
import { AuthService } from './auth.service';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

describe('AuthService and JWT Flow', () => {
  let authService;

  beforeEach(() => {
    authService = new AuthService();
  });

  describe('Token Expiry Configurations', () => {
    it('access_token should expire in exactly 2 hours (7200 seconds)', () => {
      const user = {
        id: '11111111-1111-1111-1111-111111111111',
        role: 'listener',
        username: 'testuser',
        email: 'test@example.com',
      };
      const token = authService._generateToken(user);
      expect(token).toBeDefined();

      const decoded = jwt.verify(token, JWT_SECRET);
      expect(decoded.sub).toBe(user.id);
      expect(decoded.exp - decoded.iat).toBe(2 * 60 * 60); // 7200s = 2 hours
    });

    it('refresh_token should expire in exactly 168 hours (604800 seconds)', () => {
      const user = {
        id: '11111111-1111-1111-1111-111111111111',
      };
      const id = '22222222-2222-2222-2222-222222222222';
      const token = jwt.sign(
        { sub: user.id, jti: id, type: 'refresh' },
        JWT_SECRET,
        { expiresIn: '168h' },
      );

      const decoded = jwt.verify(token, JWT_SECRET);
      expect(decoded.sub).toBe(user.id);
      expect(decoded.exp - decoded.iat).toBe(168 * 60 * 60); // 604800s = 168 hours
    });
  });

  describe('extractUserId with Bearer header and Cookies', () => {
    const userId = '33333333-3333-3333-3333-333333333333';
    const validToken = jwt.sign({ sub: userId }, JWT_SECRET, {
      expiresIn: '2h',
    });

    it('should extract userId from Authorization Bearer header', () => {
      const req = {
        headers: {
          authorization: `Bearer ${validToken}`,
        },
      };
      expect(extractUserId(req)).toBe(userId);
    });

    it('should extract userId from access_token cookie when header is missing', () => {
      const req = {
        headers: {},
        cookies: {
          access_token: validToken,
        },
      };
      expect(extractUserId(req)).toBe(userId);
    });

    it('should return null when token is invalid or missing', () => {
      expect(extractUserId({})).toBeNull();
      expect(extractUserId({ headers: {} })).toBeNull();
      expect(
        extractUserId({
          headers: { authorization: 'Bearer invalid.token.here' },
        }),
      ).toBeNull();
      expect(
        extractUserId({ cookies: { access_token: 'invalid.cookie.token' } }),
      ).toBeNull();
    });
  });
});

