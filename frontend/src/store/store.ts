import { configureStore } from '@reduxjs/toolkit';
import { useDispatch, useSelector, type TypedUseSelectorHook } from 'react-redux';
import playerReducer from './slices/playerSlice';
import uiReducer from './slices/uiSlice';
import homeDataReducer from './slices/homeDataSlice';
import messagingReducer from './slices/messagingSlice';

export const store = configureStore({
  reducer: {
    player: playerReducer,
    ui: uiReducer,
    homeData: homeDataReducer,
    messaging: messagingReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

// Typed hooks for components
export const useAppDispatch: () => AppDispatch = useDispatch;
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;

export default store;
