export type MessageType = 'TEXT' | 'TRACK' | 'PLAYLIST' | 'ARTIST';

export interface MessagingUser {
  id: string;
  username: string;
  name: string;
  avatarUrl: string | null;
  role: string;
  isVerified: boolean;
  artistId: string | null;
  online: boolean;
  lastSeenAt: string | null;
}

export interface TrackMessageMetadata {
  trackId: string;
  title: string;
  artistId?: string;
  artistName: string;
  coverUrl?: string | null;
  audioUrl?: string;
  duration?: number;
  isPremiumOnly?: boolean;
}

export interface PlaylistMessageMetadata {
  playlistId: string;
  name: string;
  ownerId?: string;
  ownerName?: string;
  ownerUsername?: string | null;
  coverUrl?: string | null;
  trackCount?: number;
  isPublic?: boolean;
}

export interface ArtistMessageMetadata {
  artistId: string;
  userId?: string | null;
  username?: string | null;
  name: string;
  avatarUrl?: string | null;
  genre?: string | null;
  isVerified?: boolean;
}

export type MessageMetadata =
  | TrackMessageMetadata
  | PlaylistMessageMetadata
  | ArtistMessageMetadata
  | Record<string, any>;

export interface ReplyPreview {
  id: string;
  senderId: string;
  sender: MessagingUser | null;
  messageType: MessageType;
  content: string;
  metadata: MessageMetadata;
  isDeleted: boolean;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  sender: MessagingUser | null;
  messageType: MessageType;
  content: string;
  metadata: MessageMetadata;
  replyToMessageId: string | null;
  replyTo: ReplyPreview | null;
  isEdited: boolean;
  editedAt: string | null;
  isDeleted: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationLastMessage {
  id: string;
  senderId: string;
  messageType: MessageType;
  content: string;
  previewText?: string;
  isDeleted?: boolean;
  createdAt: string;
}

export interface ConversationParticipantSummary extends MessagingUser {
  lastReadAt: string | null;
  lastReadMessageId: string | null;
}

export interface Conversation {
  id: string;
  participant: MessagingUser | null;
  participants: ConversationParticipantSummary[];
  lastMessage: ConversationLastMessage | null;
  lastMessageAt: string | null;
  unreadCount: number;
  markedUnread: boolean;
  isPinned: boolean;
  isMuted: boolean;
  isArchived: boolean;
  lastReadAt: string | null;
  otherLastReadAt: string | null;
  createdAt: string;
  updatedAt: string;
  created?: boolean;
}

export interface MessageNotificationItem {
  id: string;
  conversationId: string;
  messageId: string;
  sender: MessagingUser | null;
  messageType: MessageType;
  content: string;
  metadata?: MessageMetadata;
  createdAt: string;
  read: boolean;
}

export interface MessagingStatusResponse {
  user: MessagingUser;
  canMessage: boolean;
  online: boolean;
  lastSeenAt: string | null;
  conversationId: string | null;
}
