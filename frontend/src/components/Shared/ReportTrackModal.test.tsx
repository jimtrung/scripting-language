import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import playerReducer from '../../store/slices/playerSlice';
import uiReducer, { openReportTrackModal } from '../../store/slices/uiSlice';
import homeDataReducer from '../../store/slices/homeDataSlice';
import messagingReducer from '../../store/slices/messagingSlice';
import ReportTrackModal from './ReportTrackModal';

const mockSubmitTrackReport = vi.fn();

vi.mock('../../api/reporting.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/reporting.api')>();
  return {
    ...actual,
    reportingApi: {
      ...actual.reportingApi,
      submitTrackReport: (...args: any[]) => mockSubmitTrackReport(...args),
    },
  };
});

function makeStore() {
  return configureStore({
    reducer: {
      player: playerReducer,
      ui: uiReducer,
      homeData: homeDataReducer,
      messaging: messagingReducer,
    },
  });
}

describe('ReportTrackModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates copyright info and submits a track report with confirmation', async () => {
    const store = makeStore();
    store.dispatch(
      openReportTrackModal({
        id: 'track-123',
        title: 'Midnight Vinyl',
        artistId: 'artist-1',
        artistName: 'Luna Beats',
        audioUrl: '/audio/midnight.mp3',
        duration: 210,
        trackNumber: 1,
        createdAt: '',
        updatedAt: '',
      }),
    );

    mockSubmitTrackReport.mockResolvedValue({
      id: 'rep-1',
      status: 'PENDING',
      message: 'Thank you. Your report has been submitted for moderation review.',
    });

    render(
      <Provider store={store}>
        <ReportTrackModal />
      </Provider>,
    );

    expect(screen.getByText('Report Track')).toBeInTheDocument();
    expect(screen.getByText('Midnight Vinyl')).toBeInTheDocument();

    // Selecting Broken or corrupted audio does not require rights claim fields
    fireEvent.click(screen.getByLabelText(/Broken or corrupted audio/i));
    fireEvent.change(screen.getByPlaceholderText(/Provide any helpful timestamps/i), {
      target: { value: 'Cuts out at 1:10' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }));

    await waitFor(() => {
      expect(mockSubmitTrackReport).toHaveBeenCalledWith('track-123', {
        category: 'BROKEN_AUDIO',
        description: 'Cuts out at 1:10',
      });
      expect(screen.getByText('Report received')).toBeInTheDocument();
    });
  });
});
