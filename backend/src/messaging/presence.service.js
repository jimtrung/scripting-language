import { Injectable } from '@nestjs/common';
import { getRedisClient } from '../auth/otp-store';

const PRESENCE_TTL_SECONDS = 120;

function getReadyRedis() {
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const client = getRedisClient();
    if (client && client.status === 'ready') return client;
  } catch {
    // Fallback to in-memory presence
  }
  return null;
}

@Injectable()
export class PresenceService {
  constructor() {
    this.userSockets = new Map(); // userId -> Set<socketId>
    this.lastSeenMap = new Map(); // userId -> ISO string
  }

  async registerConnection(userId, socketId) {
    const key = String(userId);
    let set = this.userSockets.get(key);
    const wasOnline = Boolean(set && set.size > 0);
    if (!set) {
      set = new Set();
      this.userSockets.set(key, set);
    }
    set.add(socketId);

    const redis = getReadyRedis();
    if (redis) {
      try {
        await redis.sadd(`presence:sockets:${key}`, socketId);
        await redis.expire(`presence:sockets:${key}`, PRESENCE_TTL_SECONDS);
        await redis.set(`presence:online:${key}`, '1', 'EX', PRESENCE_TTL_SECONDS);
      } catch {
        // Ignore Redis errors, local map still tracks state
      }
    }

    return {
      becameOnline: !wasOnline,
      activeCount: set.size,
    };
  }

  async unregisterConnection(userId, socketId) {
    const key = String(userId);
    const set = this.userSockets.get(key);
    if (set) {
      set.delete(socketId);
      if (set.size === 0) {
        this.userSockets.delete(key);
      }
    }

    const nowIso = new Date().toISOString();
    let remaining = set ? set.size : 0;

    const redis = getReadyRedis();
    if (redis) {
      try {
        await redis.srem(`presence:sockets:${key}`, socketId);
        const redisCount = await redis.scard(`presence:sockets:${key}`);
        remaining = Math.max(remaining, Number(redisCount || 0));
        if (remaining === 0) {
          await redis.del(`presence:online:${key}`);
          await redis.set(`presence:last_seen:${key}`, nowIso, 'EX', 7 * 24 * 60 * 60);
        }
      } catch {
        // Ignore Redis errors
      }
    }

    if (remaining === 0) {
      this.lastSeenMap.set(key, nowIso);
    }

    return {
      becameOffline: remaining === 0,
      lastSeenAt: remaining === 0 ? nowIso : null,
      activeCount: remaining,
    };
  }

  async refreshHeartbeat(userId) {
    const key = String(userId);
    const redis = getReadyRedis();
    if (redis) {
      try {
        await redis.expire(`presence:sockets:${key}`, PRESENCE_TTL_SECONDS);
        await redis.set(`presence:online:${key}`, '1', 'EX', PRESENCE_TTL_SECONDS);
      } catch {
        // Ignore
      }
    }
  }

  async isOnline(userId) {
    const key = String(userId);
    const localSet = this.userSockets.get(key);
    if (localSet && localSet.size > 0) {
      return true;
    }

    const redis = getReadyRedis();
    if (redis) {
      try {
        const val = await redis.get(`presence:online:${key}`);
        return val === '1';
      } catch {
        return false;
      }
    }

    return false;
  }

  async getStatus(userId) {
    const key = String(userId);
    const online = await this.isOnline(key);
    if (online) {
      return { online: true, lastSeenAt: null };
    }

    let lastSeenAt = this.lastSeenMap.get(key) || null;
    if (!lastSeenAt) {
      const redis = getReadyRedis();
      if (redis) {
        try {
          lastSeenAt = (await redis.get(`presence:last_seen:${key}`)) || null;
        } catch {
          // Ignore
        }
      }
    }
    return { online: false, lastSeenAt };
  }

  async getStatuses(userIds = []) {
    const unique = [...new Set(userIds.filter(Boolean).map(String))];
    const result = {};
    await Promise.all(
      unique.map(async (id) => {
        result[id] = await this.getStatus(id);
      }),
    );
    return result;
  }
}
