import type { NotesStoreData } from './types';

export const QUICK_NOTES_MODULE_ID = 'quick-notes';
export const MAX_NOTE_ITEMS = 200;
export const MAX_NOTE_LENGTH = 8000;

export const DEFAULT_NOTES_DATA: NotesStoreData = {
  version: 1,
  items: [],
};
