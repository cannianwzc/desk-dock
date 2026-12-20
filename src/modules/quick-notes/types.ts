export type NoteKind = 'todo' | 'note';

export type NotePriority = 'normal' | 'high' | 'urgent';

export type NotesFilter = 'all' | 'todo' | 'note' | 'done' | 'pinned' | 'high' | 'urgent';

export interface NoteSubtask {
  id: string;
  text: string;
  done: boolean;
}

export interface NoteItem {
  id: string;
  kind: NoteKind;
  content: string;
  detail?: string;
  subtasks?: NoteSubtask[];
  done: boolean;
  pinned: boolean;
  priority: NotePriority;
  createdAt: number;
  updatedAt: number;
}

export interface NotesStoreData {
  version: 1;
  items: NoteItem[];
}
