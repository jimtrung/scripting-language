import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';

/**
 * Extracts the userId (sub claim) from a Bearer JWT in the Authorization header
 * or from the access_token cookie.
 * Returns null if the token is missing, malformed, or invalid.
 */
export function extractUserId(request) {
  let token = null;
  const authHeader = request?.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (request?.cookies && request?.cookies?.access_token) {
    token = request.cookies.access_token;
  }

  if (!token) {
    return null;
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.sub;
  } catch {
    return null;
  }
}

