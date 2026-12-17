import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import playerReducer from '../../store/slices/playerSlice';
import uiReducer from '../../store/slices/uiSlice';
import homeDataReducer from '../../store/slices/homeDataSlice';
import messagingReducer, {
  setConversations,
  setConversationMessages,
} from '../../store/slices/messagingSlice';
import MessagesPage from './MessagesPage';

const mockListConversations = vi.fn();
const mockGetMessages = vi.fn();
const mockSendMessage = vi.fn();
const mockMarkConversationRead = vi.fn();

vi.mock('../../api/messaging.api', () => ({
  messagingApi: {
    listConversations: (...args: any[]) => mockListConversations(...args),
    getMessages: (...args: any[]) => mockGetMessages(...args),
    sendMessage: (...args: any[]) => mockSendMessage(...args),
    markConversationRead: (...args: any[]) => mockMarkConversationRead(...args),
    getConversation: vi.fn(),
    togglePin: vi.fn(),
    toggleMute: vi.fn(),
    markUnread: vi.fn(),
    hideConversation: vi.fn(),
    editMessage: vi.fn(),
    deleteMessage: vi.fn(),
    searchUsers: vi.fn().mockResolvedValue({ users: [] }),
    createOrGetConversation: vi.fn(),
  },
}));

vi.mock('../../services/messagingSocket', () => ({
  getMessagingSocket: () => ({
    connected: false,
    emit: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  }),
  connectMessagingSocket: vi.fn(),
  disconnectMessagingSocket: vi.fn(),
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    isAuthenticated: true,
    profile: {
      userId: 'user-1',
      username: 'alice',
      name: 'Alice',
      role: 'listener',
      isPremium: true,
    },
  }),
}));

vi.mock('../../hooks/useCatalogue', () => ({
  useCatalogue: () => ({
    tracks: [],
    playlists: [],
    artists: [],
  }),
}));

function makeTestStore() {
  return configureStore({
    reducer: {
      player: playerReducer,
      ui: uiReducer,
      homeData: homeDataReducer,
      messaging: messagingReducer,
    },
  });
}

describe('MessagesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it('renders conversations, messages, shared track playback, and sends a message', async () => {
    const store = makeTestStore();
    const conv = {
      id: 'conv-1',
      participant: {
        id: 'user-2',
        username: 'luna',
        name: 'Luna Beats',
        avatarUrl: null,
        role: 'artist',
        isVerified: true,
        artistId: 'artist-2',
        online: true,
        lastSeenAt: null,
      },
      participants: [],
      lastMessage: {
        id: 'msg-1',
        senderId: 'user-2',
        messageType: 'TRACK' as const,
        content: 'Listen to this!',
        previewText: 'Shared a track: Midnight Vinyl',
        createdAt: new Date().toISOString(),
      },
      lastMessageAt: new Date().toISOString(),
      unreadCount: 1,
      markedUnread: false,
      isPinned: true,
      isMuted: false,
      isArchived: false,
      lastReadAt: null,
      otherLastReadAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const initialMessages = [
      {
        id: 'msg-1',
        conversationId: 'conv-1',
        senderId: 'user-2',
        sender: conv.participant,
        messageType: 'TRACK' as const,
        content: 'Listen to this!',
        metadata: {
          trackId: 'track-99',
          title: 'Midnight Vinyl',
          artistId: 'artist-2',
          artistName: 'Luna Beats',
          audioUrl: '/audio/midnight.mp3',
          duration: 210,
          isPremiumOnly: false,
        },
        replyToMessageId: null,
        replyTo: null,
        isEdited: false,
        editedAt: null,
        isDeleted: false,
        deletedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    store.dispatch(setConversations({ conversations: [conv], totalUnreadCount: 1 }));
    store.dispatch(
      setConversationMessages({
        conversationId: 'conv-1',
        messages: initialMessages,
        nextCursor: null,
        hasMore: false,
      }),
    );

    mockGetMessages.mockResolvedValue({
      messages: initialMessages,
      nextCursor: null,
      hasMore: false,
    });
    mockMarkConversationRead.mockResolvedValue({
      conversationId: 'conv-1',
      userId: 'user-1',
      lastReadAt: new Date().toISOString(),
    });
    mockSendMessage.mockResolvedValue({
      id: 'msg-2',
      conversationId: 'conv-1',
      senderId: 'user-1',
      sender: null,
      messageType: 'TEXT',
      content: 'Love this track!',
      metadata: {},
      replyToMessageId: null,
      replyTo: null,
      isEdited: false,
      editedAt: null,
      isDeleted: false,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/messages/conv-1']}>
          <Routes>
            <Route path="/messages/:conversationId" element={<MessagesPage />} />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Midnight Vinyl')).toBeInTheDocument();
    });

    // Clicking play on the shared track card integrates with existing Redux playerSlice
    const playBtn = screen.getByRole('button', { name: 'Play Midnight Vinyl' });
    fireEvent.click(playBtn);
    expect(store.getState().player.currentTrack?.id).toBe('track-99');
    expect(store.getState().player.isPlaying).toBe(true);

    // Sending a text message calls messagingApi.sendMessage and appends it
    const input = screen.getByLabelText('Message input');
    fireEvent.change(input, { target: { value: 'Love this track!' } });
    const sendBtn = screen.getByRole('button', { name: 'Send message' });
    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(mockSendMessage).toHaveBeenCalledWith('conv-1', {
        messageType: 'TEXT',
        content: 'Love this track!',
        replyToMessageId: null,
      });
      expect(screen.getByText('Love this track!')).toBeInTheDocument();
    });
  });
});
