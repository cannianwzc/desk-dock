export type DockEdge = 'left' | 'right' | 'top';
export type DockTheme = 'light' | 'dark';
export type ShellOverlay = 'none' | 'modules' | 'settings';

export interface DockStateSnapshot {
  stateVersion: number;
  expanded: boolean;
  pinned: boolean;
  edge: DockEdge;
  theme: DockTheme;
  nativeBackdrop: boolean;
  hasLightBg: boolean;
  hasDarkBg: boolean;
  bgOpacity: number;
  bgRevision: number;
  enabledModules: string[];
}
