import { Injectable } from '@nestjs/common';
import crypto from 'crypto';

@Injectable()
export class MessagesService {
  constructor() {
    this.messages = [
      {
        id: 'msg-1',
        sender_id: 'u-2',
        receiver_id: 'u-1',
        content: 'Hey there! How do you like the new release?',
        sent_at: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
        is_read: false,
      },
      {
        id: 'msg-2',
        sender_id: 'u-1',
        receiver_id: 'u-2',
        content: 'It sounds incredible! Loving the production quality.',
        sent_at: new Date(Date.now() - 1000 * 60 * 5).toISOString(),
        is_read: true,
      },
    ];

    this.conversations = [
      {
        user_id: 'u-2',
        name: 'Jane Artist',
        avatar_url: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330',
        last_message: 'It sounds incredible! Loving the production quality.',
        last_message_time: new Date(Date.now() - 1000 * 60 * 5).toISOString(),
        unread_count: 1,
      },
      {
        user_id: 'u-3',
        name: 'Bob Producer',
        avatar_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d',
        last_message: 'Let me know when the audio master is ready',
        last_message_time: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
        unread_count: 0,
      },
    ];
  }

  async getConversations(userId) {
    return this.conversations;
  }

  async getChatHistory(userId, otherUserId) {
    return this.messages.filter(
      (m) =>
        (m.sender_id === userId && m.receiver_id === otherUserId) ||
        (m.sender_id === otherUserId && m.receiver_id === userId) ||
        m.receiver_id === otherUserId ||
        m.sender_id === otherUserId,
    );
  }

  async sendMessage(senderId, receiverId, content) {
    const newMessage = {
      id: crypto.randomUUID(),
      sender_id: senderId,
      receiver_id: receiverId,
      content,
      sent_at: new Date().toISOString(),
      is_read: false,
    };
    this.messages.push(newMessage);
    return newMessage;
  }
}

