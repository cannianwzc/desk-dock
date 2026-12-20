export type DockEdge = 'left' | 'right' | 'top';
export type DockTheme = 'light' | 'dark';
export type ShellOverlay = 'none' | 'modules' | 'settings';
export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface DockStateSnapshot {
  stateVersion: number;
  expanded: boolean;
  pinned: boolean;
  edge: DockEdge;
  theme: DockTheme;
  paletteId: string;
  nativeBackdrop: boolean;
  hasLightBg: boolean;
  hasDarkBg: boolean;
  bgOpacity: number;
  bgRevision: number;
  enabledModules: string[];
}
